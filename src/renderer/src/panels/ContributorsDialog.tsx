import './ContributorsDialog.css';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Copy, FolderInput, Link2, Plus, RefreshCw, Trash2, UserX } from 'lucide-react';
import {
  DEFAULT_INVITE_WINDOW,
  INVITE_WINDOWS,
  type ContributorHost,
  type ContributorLink,
  type ContributorsResult,
  type ContributorsView,
  type ContributorTargets,
  type GrantRole,
  type InviteTarget,
  type InviteWindow,
  type TrustInput,
  targetKey
} from '@shared/editorial/management';
import { MAX_ASSIGNMENTS_PER_GRANT } from '@shared/editorial/limits';
import { api, confirmDialog, dismissToast, getState, setState, toast, toastWithId, useStore } from '../store';
import { dialogOpener, Facts, Field, Modal, Segmented, Spinner, SwitchRow } from '../components/ui';

/**
 * The Contributors dialog (#4344): personal links that let a writer draft posts and pages in their browser, without an
 * account, from Share and from Content. The owner chooses who a link is for, what they may write, the site author
 * their work is credited to, how long it lasts and whether it takes photos; then copies it, sees whether a browser has
 * claimed it, gives a fresh one to a writer who moved browsers, revokes it, and (for an Author or an Editor) decides
 * whether their work is applied without review. A link's secret is never held here: the main process puts it on the
 * clipboard, so it stays out of the editor's state and logs.
 *
 * Laid out so the arrangement is checked where it is made and read back the same way later (#5959): the form groups
 * who, their brief, their link and review in sections, and its footer says what the link will give beside the button
 * that makes it; each current link is a card of labelled lines (what they write, the note, the link's lifetime, who
 * reviews whom, what happens without the owner), an Editor's card hangs from its writer's, and ended links take a line
 * each. The sentence for what happens without the owner is the same in both places (`handlingWords`).
 */

/** How often the dialog asks the relay how the links stand while it is open. */
const REFRESH_MS = 15_000;

const ROLE_LABELS: Record<GrantRole, string> = { contributor: 'Contributor', author: 'Author', editor: 'Editor' };
const ROLE_HINTS: Record<GrantRole, string> = {
  contributor: 'Sends drafts for you to review. Nothing they write is applied until you accept it.',
  author: 'Writes what you give them. You can let their work apply without reviewing it.',
  editor: 'Writes what you give them, with the same trust as an Author. To have an Editor review a writer, name one on that writer’s link.'
};
const WINDOW_LABELS: Record<InviteWindow, string> = { 1: '1 day', 7: '7 days', 30: '30 days' };

const STATE_WORDS: Record<ContributorLink['state'], { label: string; tone: string }> = {
  pending: { label: 'Waiting for the relay', tone: 'amber' },
  unclaimed: { label: 'Not opened yet', tone: 'accent' },
  claimed: { label: 'Opened in a browser', tone: 'green' },
  expired: { label: 'Ended', tone: '' },
  revoked: { label: 'Revoked', tone: 'red' }
};

const CLOSED_COPY =
  'While SiteOrigin Studio is closed, what writers send waits at the relay, encrypted, for up to 30 days. Nothing is accepted or published until you open this project again.';

const day = (at: number) => new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
/** A moment within the next day or so: its date and time ("Dec 15, 9:00 AM"), since a day alone would not say when. */
const moment = (at: number) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** What a request answered, when it was done (its value may be null), or null and a toast saying why it was refused. */
async function ask<T>(request: Promise<ContributorsResult<T>>): Promise<{ value: T } | null> {
  const r = await request.catch((e: unknown): ContributorsResult<T> => ({ ok: false, message: (e as Error).message }));
  if (r.ok) return { value: r.value };
  toast(r.message, 'error');
  return null;
}

/** Open the Contributors dialog of the project open now, with a collection's new entries chosen for a new link. */
export function openContributors(collectionId?: string): void {
  const opening = getState().snapshot?.workspaceKey;
  if (opening) setState({ modal: { kind: 'contributors', opening, ...(collectionId ? { collectionId } : {}) } });
}

/**
 * Opening a project in a folder other than the one its contributor links were kept for, as a moved project is: it says
 * so once, with the way to choose, since nothing writers send is taken in until then. A copy says nothing: the original
 * receives them.
 */
let movedNotice: number | null = null;

export function useMovedContributorsNotice(opening: string | undefined): void {
  useEffect(() => {
    if (!opening) return;
    let live = true;
    void Promise.resolve()
      .then(() => api.project.editorialContributors(opening, false))
      .then(
        (r) => {
          if (!live || !r?.ok || r.value?.state !== 'moved' || getState().snapshot?.workspaceKey !== opening) return;
          movedNotice = toastWithId(
            'This project was moved, so what its writers send waits at the relay until you choose to receive it here.',
            'info',
            { label: 'Contributor links…', run: () => openContributors(), opening },
            true
          );
        },
        () => {}
      );
    return () => {
      live = false;
    };
  }, [opening]);
}

export function ContributorsDialog({ opening, collectionId }: { opening: string; collectionId?: string }) {
  const [view, setView] = useState<ContributorsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(!!collectionId);
  /** The collection the dialog was opened from: chosen for the first new link only, never for later ones. */
  const [preset, setPreset] = useState(collectionId);
  /** What opened the dialog: focus goes back there when it closes, after any number of turns between list and form. */
  const [opener] = useState(() => (typeof document === 'undefined' ? null : dialogOpener()));
  /** The links just made: the writer's, and the Editor's made with it. */
  const [fresh, setFresh] = useState<string[]>([]);
  /**
   * The look under way. A change asks for one more after it (`again`), and awaiting it sees both; the timer's looks
   * never queue, so a slow relay never keeps a change waiting on look after look.
   */
  const asking = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  /** The view the last look gave, read by what acts on a link once it has looked again. */
  const latest = useRef<ContributorsView | null>(null);
  /** Whether the dialog is still on screen: what finishes after it closed does nothing more. */
  const shown = useRef(true);
  useEffect(
    () => () => {
      shown.current = false;
    },
    []
  );
  const close = () => setState({ modal: null });

  const load = useCallback(
    (refresh: boolean, after = false): Promise<void> => {
      if (asking.current) {
        if (after) again.current = true;
        return asking.current;
      }
      const look = (async () => {
        try {
          do {
            again.current = false;
            const r = await api.project
              .editorialContributors(opening, refresh)
              .catch((e: unknown) => ({ ok: false as const, message: (e as Error).message }));
            if (!shown.current) return;
            if (r.ok) {
              latest.current = r.value;
              setView(r.value);
              setProblem(null);
            } else setProblem(r.message);
          } while (again.current);
        } finally {
          asking.current = null;
        }
      })();
      asking.current = look;
      return look;
    },
    [opening]
  );

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(true), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  /** Run one change, then look again: the dialog stays busy until it shows what the change did. */
  const act = async <T,>(request: () => Promise<ContributorsResult<T>>): Promise<{ value: T } | null> => {
    setBusy(true);
    try {
      return await ask(request());
    } finally {
      if (shown.current) await load(true, true);
      if (shown.current) setBusy(false);
    }
  };

  /**
   * The clipboard holds one link: copies run one after another in the order asked, so a slow check of one link can
   * never land after a later one and leave the wrong person's link copied. Says whether this one was copied.
   */
  const clipboard = useRef<Promise<unknown>>(Promise.resolve());
  const copy = (link: Pick<ContributorLink, 'grantId' | 'generation' | 'name'>): Promise<boolean> => {
    const turn = clipboard.current.then(async () => {
      if (!shown.current) return false;
      if (!(await ask(api.project.editorialCopyLink(opening, { grantId: link.grantId, generation: link.generation })))) return false;
      toast(`Link copied. Send it to ${link.name} yourself: anyone with it can open it until it is claimed.`, 'success');
      return true;
    });
    clipboard.current = turn.catch(() => undefined);
    return turn;
  };

  /** Copy a link just made, once the view shows it can be: otherwise say when it can. */
  const copyMade = async (ref: { grantId: string; generation: number }, name: string): Promise<boolean> => {
    const now = latest.current;
    const made = now?.state === 'bound' ? now.links.find((l) => l.grantId === ref.grantId && l.generation === ref.generation) : null;
    if (!shown.current) return false;
    if (made?.copyable) return copy({ ...ref, name });
    toast(`The link for ${name} is made. Copy it here once the relay has registered it.`, 'info');
    return false;
  };

  // The dialog opens on a spinner: once the list arrives, its first action takes focus, unless the owner moved it.
  const arrived = !!view;
  useEffect(() => {
    if (!arrived) return;
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (at && at !== document.body && !at.matches('.modal, .modal-head *')) return;
      document.querySelector<HTMLElement>('.modal [data-autofocus]:not(:disabled)')?.focus();
    });
  }, [arrived]);

  const title = 'Contributor links';
  if (!view)
    return (
      <Modal title={title} icon={<Link2 />} onClose={close} opener={opener}>
        {problem ? (
          <div className="contributors-problem" role="alert">
            <p>{problem}</p>
            <button type="button" className="btn" onClick={() => void load(true)}>
              Try again
            </button>
          </div>
        ) : (
          <div className="contributors-loading">
            <Spinner />
          </div>
        )}
      </Modal>
    );

  if (view.state === 'bound' && creating)
    return (
      <NewLinkForm
        opening={opening}
        host={view.host}
        room={view.room}
        collectionId={preset}
        opener={opener}
        onCancel={() => {
          setPreset(undefined);
          setCreating(false);
        }}
        onCreated={async (ref, name) => {
          if (!shown.current) return;
          setPreset(undefined);
          setCreating(false);
          // Nothing else is copied while the writer's link is: the clipboard holds one link at a time.
          setBusy(true);
          let editor: ContributorLink | undefined;
          let copied = false;
          try {
            await load(true, true);
            const now = latest.current;
            editor = now?.state === 'bound' ? now.links.find((l) => l.reviews.some((w) => w.grantId === ref.grantId)) : undefined;
            setFresh(editor ? [ref.grantId, editor.grantId] : [ref.grantId]);
            copied = await copyMade(ref, name);
          } finally {
            if (shown.current) setBusy(false);
          }
          // Where the keyboard goes next: the Editor's Copy link once the writer's link is on the clipboard (it is the
          // next to send); otherwise the writer's own row, which still has its link to send; else New link.
          const next = copied && editor ? editor.grantId : ref.grantId;
          requestAnimationFrame(() => {
            const row = document.querySelector<HTMLElement>(`[data-grant="${CSS.escape(next)}"]`);
            (
              row?.querySelector<HTMLElement>('[data-action="copy"]:not(:disabled)') ??
              row?.querySelector<HTMLElement>('button:not(:disabled)') ??
              document.querySelector<HTMLElement>('.modal [data-autofocus]:not(:disabled)')
            )?.focus();
          });
        }}
      />
    );

  return (
    <Modal
      title={title}
      icon={<Link2 />}
      onClose={close}
      opener={opener}
      wide={view.state === 'bound'}
      busy={busy}
      footer={
        <>
          {view.state === 'bound' && (
            <button type="button" className="btn btn-ghost" onClick={() => void load(true)} disabled={busy}>
              <RefreshCw aria-hidden="true" /> Refresh
            </button>
          )}
          <span className="grow" />
          {view.state === 'moved' ? (
            <>
              <button type="button" className="btn" onClick={close} disabled={busy}>
                Keep paused
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  void act(() => api.project.editorialRebind(opening)).then((done) => {
                    if (done && movedNotice !== null) dismissToast(movedNotice);
                  })
                }
              >
                <FolderInput aria-hidden="true" /> Receive contributions here
              </button>
            </>
          ) : view.state === 'unenrolled' ? (
            <>
              <button type="button" className="btn" onClick={close} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !view.relay.ok}
                onClick={() => void act(() => api.project.editorialEnable(opening))}
              >
                Turn on contributor links
              </button>
            </>
          ) : view.state === 'bound' ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || view.room === 0}
              onClick={() => setCreating(true)}
              data-autofocus
            >
              <Plus aria-hidden="true" /> New link
            </button>
          ) : (
            <button type="button" className="btn" onClick={close}>
              Close
            </button>
          )}
        </>
      }
    >
      {view.state === 'read-only' && <p>{view.reason}</p>}
      {view.state === 'unenrolled' && (
        <div className="contributors-intro">
          <p>
            Give a writer a personal link to draft posts and pages in their browser, without an account. What they send is encrypted in
            their browser and waits for you to review it here.
          </p>
          <p className="muted">{CLOSED_COPY}</p>
          {view.relay.ok ? (
            <p className="muted">
              Links go through <code>{new URL(view.relay.url).host}</code>.
            </p>
          ) : (
            <p className="contributors-error" role="alert">
              {view.relay.message}
            </p>
          )}
        </div>
      )}
      {view.state === 'moved' && (
        <div className="contributors-intro">
          <p>
            This project’s contributor links are kept for the folder it was in before, <code>{view.boundDir}</code>. Nothing writers send is
            taken in here until you choose.
          </p>
          <p className="muted">
            Receive contributions here if you moved the project. Keep paused if this is a duplicate and the original is still in use.
          </p>
        </div>
      )}
      {view.state === 'copied' && (
        <p>
          This folder is a copy of the project. Its contributor links and what writers send stay with the original at{' '}
          <code>{view.boundDir}</code>.
        </p>
      )}
      {view.state === 'bound' && (
        <LinkList opening={opening} view={view} fresh={fresh} busy={busy} act={act} copy={copy} copyMade={copyMade} />
      )}
    </Modal>
  );
}

/**
 * What happens to a writer's work without the owner, in a sentence (#5959): the same words for a link being made and
 * for one in the list, so the answer reads the same before the link is copied and a week later. `deploy` is where an
 * accepted piece goes next, `stale` when Auto-deploy was kept for a host the project no longer publishes to.
 */
function handlingWords({
  role,
  autoAccept,
  deployTo,
  stale,
  reviewer
}: {
  role: GrantRole;
  autoAccept: boolean;
  deployTo: string | null;
  stale?: boolean;
  /** The Editor named to review it, with whether what they accept is applied without the owner. */
  reviewer: { name: string; autoAccept: boolean; deployTo: string | null } | null;
}): { text: string; warn: boolean } {
  if (role !== 'contributor' && autoAccept) {
    const before = reviewer ? `, before ${reviewer.name} reads it` : '';
    return { text: `Can be applied without your review${before}${deployTo ? `, and deployed to ${deployTo}` : ''}`, warn: !!stale };
  }
  if (reviewer?.autoAccept)
    return {
      text: `Can be applied once ${reviewer.name} accepts it${reviewer.deployTo ? `, and deployed to ${reviewer.deployTo}` : ''}`,
      warn: false
    };
  if (reviewer) return { text: `${reviewer.name} recommends what to do, then you decide`, warn: false };
  return { text: 'You review everything they send', warn: false };
}

/**
 * What an Editor's review of its writers' work comes to, as the sentence the list gives it: a writer trusted with
 * Auto-accept is applied without waiting for the review, and what the Editor accepts is applied without the owner when
 * the Editor has Auto-accept (anything a writer's Auto-accept holds back still comes to them).
 */
function reviewingWords(autoAccept: boolean, deployTo: string | null, writers: Array<{ name: string; autoAccept: boolean }>): string {
  const ahead = writers.filter((w) => w.autoAccept);
  const own = autoAccept
    ? `what they accept can be applied without you${deployTo ? `, and deployed to ${deployTo}` : ''}`
    : 'they recommend what to do, then you decide';
  const Own = own[0].toUpperCase() + own.slice(1);
  if (ahead.length && ahead.length === writers.length)
    return `${names(writers)}’s work, which can be applied before this review. When something still waits for review, ${own}.`;
  const lead = ahead.length ? ` ${names(ahead)}’s can be applied before it.` : '';
  return `${names(writers)}’s work. ${Own}.${lead}`;
}

/** Names joined as a sentence says them: "Mina Patel", "Mina Patel and Sam Rivers", "A, B and C". */
const names = (people: Array<{ name: string }>) =>
  people.length < 2
    ? (people[0]?.name ?? '')
    : `${people
        .slice(0, -1)
        .map((p) => p.name)
        .join(', ')} and ${people.at(-1)!.name}`;

/** Live links in the order the list gives them, each Editor straight after the first writer it reviews. */
function paired(links: ContributorLink[]): ContributorLink[] {
  const placed = new Set<string>();
  const out: ContributorLink[] = [];
  const reviewer = (l: ContributorLink) => (l.reviewer ? links.find((x) => x.grantId === l.reviewer!.grantId) : undefined);
  for (const l of links) {
    if (placed.has(l.grantId)) continue;
    // An Editor waits for the writer it reviews, when that writer is in the list.
    if (l.reviews.some((w) => links.some((x) => x.grantId === w.grantId && !placed.has(x.grantId) && x !== l))) continue;
    out.push(l);
    placed.add(l.grantId);
    const editor = reviewer(l);
    if (editor && !placed.has(editor.grantId)) {
      out.push(editor);
      placed.add(editor.grantId);
    }
  }
  for (const l of links) if (!placed.has(l.grantId)) out.push(l);
  return out;
}

function LinkList({
  opening,
  view,
  fresh,
  busy,
  act,
  copy,
  copyMade
}: {
  opening: string;
  view: Extract<ContributorsView, { state: 'bound' }>;
  fresh: string[];
  busy: boolean;
  act: <T>(request: () => Promise<ContributorsResult<T>>) => Promise<{ value: T } | null>;
  copy: (link: ContributorLink) => Promise<unknown>;
  copyMade: (ref: { grantId: string; generation: number }, name: string) => Promise<unknown>;
}) {
  const authors = useStore((s) => s.snapshot?.state.authors?.authors);
  const isEnded = (l: ContributorLink) => l.state === 'revoked' || l.state === 'expired';
  const live = paired(view.links.filter((l) => !isEnded(l)));
  const ended = view.links.filter(isEnded);
  const list = useRef<HTMLDivElement>(null);
  const groupId = useId();
  /**
   * Where focus goes once a change to a link has shown (#5959): the control it was on, on the same person's row, or
   * that row's first control, or New link. A change disables the row while it runs, which drops focus to the page.
   */
  const returnTo = useRef<{ grantId: string; action: string } | null>(null);
  /** The control in the list that last had focus, and whose row it was: a look again can take it away (a link opened). */
  const lastFocus = useRef<{ el: HTMLElement; grantId: string | null } | null>(null);
  useEffect(() => {
    if (busy || !list.current) return;
    const at = document.activeElement;
    const lost = !at || at === document.body || at.classList.contains('modal');
    const gone = lastFocus.current && !lastFocus.current.el.isConnected ? lastFocus.current : null;
    const want = returnTo.current ?? (lost && gone ? { grantId: gone.grantId ?? '', action: 'first' } : null);
    if (!want) return;
    returnTo.current = null;
    lastFocus.current = null;
    if (!lost && at?.closest('.modal')) return;
    const row = list.current.querySelector<HTMLElement>(`[data-grant="${CSS.escape(want.grantId)}"]`);
    const target =
      (want.action === 'trust' ? row?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') : null) ??
      (want.action === 'deploy' ? row?.querySelector<HTMLElement>('[role="switch"]') : null) ??
      row?.querySelector<HTMLElement>(`[data-action="${want.action}"]:not(:disabled)`) ??
      (want.action === 'trust' || want.action === 'deploy' ? row?.querySelector<HTMLElement>('[data-action="change"]') : null) ??
      row?.querySelector<HTMLElement>('button:not(:disabled)') ??
      list.current.closest('.modal')?.querySelector<HTMLElement>('.modal-foot .btn-primary');
    target?.focus();
    // Auto-accept turned on opens Auto-deploy under it: the whole choice comes into view, clear of the footer.
    if (want.action === 'trust') row?.querySelector('.contributors-trust')?.scrollIntoView({ block: 'nearest' });
  }, [busy, view]);
  const run = <T,>(grantId: string, action: string, request: () => Promise<ContributorsResult<T>>) => {
    // A revoked link moves to Ended links: focus stays among the current ones, on the next (or the one before).
    const at = live.findIndex((l) => l.grantId === grantId);
    const next = action === 'revoke' && at >= 0 ? (live[at + 1] ?? live[at - 1]) : undefined;
    // The last current link revoked: focus goes to New link, not to its row among the ended ones.
    returnTo.current = next
      ? { grantId: next.grantId, action: 'first' }
      : action === 'revoke'
        ? { grantId: '', action: 'first' }
        : { grantId, action };
    return act(request);
  };
  const policyOf = (grantId: string) => view.links.find((l) => l.grantId === grantId);
  /** The writers an Editor reviews, with whether each is applied without waiting for that review. */
  const writersOf = (l: ContributorLink) =>
    l.reviews.map((w) => {
      const x = policyOf(w.grantId);
      return { name: w.name, autoAccept: !!x && x.role !== 'contributor' && x.policy.autoAccept };
    });
  const deploysTo = (l: ContributorLink | undefined) =>
    l && view.host && l.policy.autoAccept && l.policy.autoDeploy === view.host.bindingId ? view.host.label : null;
  return (
    <div
      className="contributors"
      ref={list}
      onFocus={(e) => {
        const el = e.target as HTMLElement;
        lastFocus.current = { el, grantId: el.closest('[data-grant]')?.getAttribute('data-grant') ?? null };
      }}
    >
      {!view.provisioned && (
        <p className="contributors-note" role="status">
          Setting up this project’s mailbox at the relay. Links made now are registered as soon as it is ready.
        </p>
      )}
      {view.statusProblem && (
        <p className="contributors-note" role="status">
          {view.statusProblem}
        </p>
      )}
      {view.links.length === 0 ? (
        <div className="contributors-empty">
          <p>No links yet. Make one for each writer with New link: a link is personal, and works in the first browser that opens it.</p>
        </div>
      ) : (
        <>
          {live.length > 0 && (
            <section className="contributors-group" aria-labelledby={`${groupId}-live`}>
              <h3 className="contributors-group-title" id={`${groupId}-live`}>
                Current links <span className="contributors-count">{live.length}</span>
              </h3>
              <ul className="contributors-list">
                {live.map((link) => {
                  const editor = link.reviewer ? policyOf(link.reviewer.grantId) : undefined;
                  return (
                    <LinkRow
                      key={link.grantId}
                      opening={opening}
                      link={link}
                      host={view.host}
                      authorName={link.authorId ? (authors?.[link.authorId]?.name ?? null) : null}
                      reviewer={
                        link.reviewer
                          ? { name: link.reviewer.name, autoAccept: !!editor?.policy.autoAccept, deployTo: deploysTo(editor) }
                          : null
                      }
                      writers={writersOf(link)}
                      pairedAbove={!!link.reviews.length && live[live.indexOf(link) - 1]?.reviewer?.grantId === link.grantId}
                      fresh={fresh.includes(link.grantId)}
                      busy={busy}
                      run={run}
                      copy={copy}
                      copyMade={copyMade}
                    />
                  );
                })}
              </ul>
            </section>
          )}
          {ended.length > 0 && (
            <section className="contributors-group" aria-labelledby={`${groupId}-ended`}>
              <h3 className="contributors-group-title" id={`${groupId}-ended`}>
                Ended links <span className="contributors-count">{ended.length}</span>
              </h3>
              <ul className="contributors-list contributors-ended">
                {ended.map((link) => (
                  <EndedRow key={link.grantId} opening={opening} link={link} busy={busy} run={run} copyMade={copyMade} writers={[]} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {view.room === 0 && <p className="muted">This project has as many working links as it can keep. Revoke one to make room.</p>}
      <p className="muted contributors-closed">{CLOSED_COPY}</p>
    </div>
  );
}

type Run = <T>(grantId: string, action: string, request: () => Promise<ContributorsResult<T>>) => Promise<{ value: T } | null>;

/** Ask before a fresh link replaces this one, then make it and copy it once it can be. */
function askReissue(
  opening: string,
  link: ContributorLink,
  run: Run,
  copyMade: (ref: { grantId: string; generation: number }, name: string) => Promise<unknown>,
  writers: Array<{ name: string; autoAccept: boolean }>
) {
  const trustedBefore = link.role !== 'contributor' && link.policy.autoAccept;
  const ended = link.state === 'revoked' || link.state === 'expired';
  const window = link.days === 1 ? '1 day' : `${link.days} days`;
  const titles = link.assignments.map((a) => ({ name: a.title }));
  const listed = titles.length <= 3 ? names(titles) : `${names(titles.slice(0, 2))} and ${titles.length - 2} more`;
  const what = link.assignments.length
    ? ` The new link gives them the same ${link.assignments.length === 1 ? 'thing' : 'things'} to write (${listed}), read from the project as it is now, for ${window}${link.allowAttachments ? ', and they can attach photos' : ''}.`
    : ` The new link has nothing to write and nobody to review: an Editor reviews only through the link they were given with the writer’s. To have them review again, make the writer a new link and name them as its Editor.`;
  const old = ended
    ? 'Their old link no longer works.'
    : 'The link they have now stops working once the relay has the new one. What they sent from it before then still comes to you to review; anything not sent stays in that browser.';
  const trust =
    trustedBefore && !ended
      ? ` Their work is reviewed before it is applied again${link.policy.autoDeploy ? ', and not deployed,' : ''} until you turn Auto-accept back on.`
      : '';
  const pairing = link.reviewer
    ? ` ${link.reviewer.name} no longer reviews their work: make a new link with an Editor to have one review it again.`
    : writers.length && link.assignments.length
      ? ` They no longer review ${names(writers)}’s work.`
      : '';
  return async () => {
    const ok = await confirmDialog({
      title: `Give ${link.name} a fresh link?`,
      body: `${old}${what}${trust}${pairing}`,
      confirmLabel: 'Make a fresh link'
    });
    if (!ok) return;
    const ref = { grantId: link.grantId, generation: link.generation };
    const next = await run(link.grantId, 'fresh', () => api.project.editorialReissue(opening, ref));
    if (next) await copyMade(next.value, link.name);
  };
}

/** What a revoked Editor's writers' work does next, for the question asked before revoking it. */
function revokeReviews(writers: Array<{ name: string; autoAccept: boolean }>): string {
  if (!writers.length) return '';
  const waits = writers.filter((w) => !w.autoAccept);
  const ahead = writers.filter((w) => w.autoAccept);
  return [
    waits.length ? ` What ${names(waits)} send${waits.length === 1 ? 's' : ''} then waits for you alone.` : '',
    ahead.length ? ` ${names(ahead)}’s work is still applied without review, as Auto-accept is on for it.` : ''
  ].join('');
}

/** How long a link lasts, as it stands now: when it must be opened by, or when it stops. */
function lifetime(link: ContributorLink): string[] {
  const window = `${link.days === 1 ? '1 day' : `${link.days} days`} once opened`;
  switch (link.state) {
    case 'pending':
      return [window];
    case 'unclaimed':
      return [`Open by ${moment(link.expiresAt)}`, window];
    case 'claimed':
      return [`Works until ${day(link.expiresAt)}`];
    case 'expired':
      return [`Ended ${day(link.expiresAt)}`];
    case 'revoked':
      return [];
  }
}

function LinkRow({
  opening,
  link,
  host,
  authorName,
  reviewer,
  writers,
  pairedAbove,
  fresh,
  busy,
  run,
  copy,
  copyMade
}: {
  opening: string;
  link: ContributorLink;
  host: ContributorHost | null;
  authorName: string | null;
  reviewer: { name: string; autoAccept: boolean; deployTo: string | null } | null;
  /** For an Editor, the writers it reviews, with whether each is applied without waiting for that review. */
  writers: Array<{ name: string; autoAccept: boolean }>;
  /** An Editor straight after the writer it reviews: drawn as part of that writer's pair. */
  pairedAbove: boolean;
  fresh: boolean;
  busy: boolean;
  run: Run;
  copy: (link: ContributorLink) => Promise<unknown>;
  copyMade: (ref: { grantId: string; generation: number }, name: string) => Promise<unknown>;
}) {
  const uid = useId();
  const ref = { grantId: link.grantId, generation: link.generation };
  const state = STATE_WORDS[link.state];
  const trusted = link.role !== 'contributor';
  // Auto-deploy as kept goes to one host: shown on only while that is the host the project publishes to now.
  const deploysHere = !!host && link.policy.autoDeploy === host.bindingId;
  const deploysElsewhere = !!link.policy.autoDeploy && !deploysHere;
  // An Editor left with nothing to write and nobody to review has no work for review and publishing to govern.
  // A link with something to write or someone to review: an Editor left with neither has nothing worth sending.
  const active = link.assignments.length > 0 || link.reviews.length > 0;
  const governs = trusted && active;
  const stale = governs && link.policy.autoAccept && deploysElsewhere;
  // Opened by itself only when there is something to put right here: Auto-deploy kept for a host no longer used.
  const [changing, setChanging] = useState(governs && stale && !!host);
  const [wholeNote, setWholeNote] = useState(false);
  const [allTasks, setAllTasks] = useState(false);
  const setTrust = (trust: TrustInput, from: 'trust' | 'deploy') =>
    void run(link.grantId, from, () => api.project.editorialSetTrust(opening, ref, trust));
  const reissue = askReissue(opening, link, run, copyMade, writers);
  const revoke = async () => {
    const ok = await confirmDialog({
      title: `Revoke ${link.name}’s link?`,
      body: `SiteOrigin Studio takes nothing more from it at once, and the relay stops it as soon as SiteOrigin Studio can tell it. What it sent that you have not reviewed yet is never applied on its own.${revokeReviews(writers)}`,
      confirmLabel: 'Revoke link',
      danger: true
    });
    if (ok) await run(link.grantId, 'revoke', () => api.project.editorialRevoke(opening, ref));
  };
  const own = link.assignments.length > 0;
  const work = own
    ? handlingWords({
        role: link.role,
        autoAccept: link.policy.autoAccept,
        deployTo: link.policy.autoAccept && deploysHere ? host!.label : null,
        stale,
        reviewer
      })
    : null;
  const staleWords = stale
    ? host
      ? `Not deployed: Auto-deploy was on for a host this project no longer publishes to. ${changing ? `Turn it on below to deploy to ${host.label}, or leave it off.` : `Open Change review and publishing to deploy to ${host.label} or leave it off.`}`
      : `Not deployed: this project has no publishing host now. ${changing ? 'Turn Auto-deploy off below to stop this notice.' : 'Open Change review and publishing to turn Auto-deploy off.'}`
    : null;
  // Whether the note runs past its two lines, as rendered: measured, and again whenever the card's width changes.
  const noteText = useRef<HTMLSpanElement>(null);
  const [noteOverflows, setNoteOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = noteText.current;
    if (!el || wholeNote) return;
    const measure = () => setNoteOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [link.note, wholeNote]);
  const longNote = noteOverflows || wholeNote;
  const shown = allTasks ? link.assignments : link.assignments.slice(0, 3);
  const more = link.assignments.length - shown.length;
  const nameId = `${uid}-name`;
  return (
    <li className={`contributors-row${fresh ? ' fresh' : ''}${pairedAbove ? ' paired' : ''}`} data-grant={link.grantId}>
      <div className="contributors-head">
        <strong className="contributors-name" id={nameId}>
          {link.name}
        </strong>
        <span className="contributors-role">{ROLE_LABELS[link.role]}</span>
        <span className={`badge ${state.tone}`}>{link.revokePending ? 'Revoked, telling the relay' : state.label}</span>
        <span className="grow" />
        <span className="contributors-actions">
          {link.copyable && active && (
            <button
              type="button"
              className="btn btn-sm"
              data-action="copy"
              disabled={busy}
              aria-describedby={nameId}
              onClick={() => void copy(link)}
            >
              <Copy aria-hidden="true" /> Copy link
            </button>
          )}
          {link.state !== 'pending' && !link.revokePending && own && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              data-action="fresh"
              disabled={busy}
              aria-describedby={nameId}
              onClick={() => void reissue()}
            >
              <RefreshCw aria-hidden="true" /> Fresh link
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            data-action="revoke"
            disabled={busy}
            aria-describedby={nameId}
            onClick={() => void revoke()}
          >
            <UserX aria-hidden="true" /> Revoke
          </button>
        </span>
      </div>
      <dl className="contributors-details">
        {own && (
          <div>
            <dt>Writes</dt>
            <dd>
              <ul className="contributors-assignments">
                {shown.map((a, i) => (
                  <li key={i}>{a.title}</li>
                ))}
              </ul>
              {(more > 0 || allTasks) && link.assignments.length > 3 && (
                <button
                  type="button"
                  className="link-btn contributors-more"
                  aria-expanded={allTasks}
                  aria-describedby={nameId}
                  onClick={() => setAllTasks(!allTasks)}
                >
                  {allTasks ? 'Show fewer' : `And ${more} more`}
                </button>
              )}
            </dd>
          </div>
        )}
        {link.note && (
          <div>
            <dt>Note</dt>
            <dd>
              <span ref={noteText} className={`contributors-note-text${wholeNote ? '' : ' clamped'}`}>
                {link.note}
              </span>
              {longNote && (
                <button
                  type="button"
                  className="link-btn contributors-more"
                  aria-expanded={wholeNote}
                  aria-describedby={nameId}
                  onClick={() => setWholeNote(!wholeNote)}
                >
                  {wholeNote ? 'Show less of the note' : 'Show the whole note'}
                </button>
              )}
            </dd>
          </div>
        )}
        <div>
          <dt>Link</dt>
          <dd>
            <Facts>
              {lifetime(link)}
              {own ? (link.allowAttachments ? 'Can attach photos' : 'No photos') : ''}
              {authorName ? `Credited to ${authorName}` : ''}
            </Facts>
            {link.state === 'unclaimed' && !link.copyable && active && (
              <span className="contributors-aside">
                {own
                  ? 'It can be copied only while the project stays open from when it was made. To send it again, make a fresh link.'
                  : 'It can be copied only while the project stays open from when it was made. To send it again, make the writer a new link and name this Editor on it.'}
              </span>
            )}
            {link.state === 'pending' && active && (
              <span className="contributors-aside">
                It can be copied once the relay has registered it, while the project stays open from when it was made.
              </span>
            )}
          </dd>
        </div>
        {(link.reviews.length > 0 || (link.role === 'editor' && !own)) && (
          <div>
            <dt>Reviews</dt>
            <dd>
              {link.reviews.length
                ? reviewingWords(link.policy.autoAccept, link.policy.autoAccept && deploysHere ? host!.label : null, writers)
                : 'Nobody now: the writer’s link it was made with has been replaced or has ended.'}
              {!work && staleWords && <span className="contributors-warn"> {staleWords}</span>}
            </dd>
          </div>
        )}
        {work && (
          <div>
            <dt>Their work</dt>
            <dd>
              {work.text}.{staleWords && <span className="contributors-warn"> {staleWords}</span>}
            </dd>
          </div>
        )}
      </dl>
      {governs && (
        <div className="contributors-trust-wrap">
          <button
            type="button"
            className="link-btn contributors-change"
            data-action="change"
            aria-expanded={changing}
            aria-controls={`${uid}-trust`}
            aria-describedby={nameId}
            onClick={() => setChanging(!changing)}
          >
            {`${changing ? 'Hide' : 'Change'} ${host || stale ? 'review and publishing' : 'review'}`}
          </button>
          {changing && (
            <fieldset className="contributors-trust" id={`${uid}-trust`} disabled={busy}>
              <span className="contributors-trust-label" aria-hidden="true">
                {own ? 'Their work' : 'What they accept'}
              </span>
              <Segmented
                radio
                label={own ? `${link.name}’s work` : `What ${link.name} accepts`}
                value={link.policy.autoAccept ? 'auto' : 'review'}
                options={[
                  { value: 'review', label: 'Review before applying' },
                  { value: 'auto', label: 'Auto-accept' }
                ]}
                onChange={(v) =>
                  setTrust({ autoAccept: v === 'auto', autoDeploy: v === 'auto' && deploysHere ? link.policy.autoDeploy : null }, 'trust')
                }
              />
              {link.policy.autoAccept && (
                <span className="contributors-aside">
                  Applied as soon as it arrives when nothing else changed the same place. Anything else waits for review.
                </span>
              )}
              {host && link.policy.autoAccept && (
                <SwitchRow
                  checked={deploysHere}
                  disabled={busy}
                  label={`Auto-deploy to ${host.label}`}
                  hint="Only when the site has no other changes and what is live is exactly what SiteOrigin Studio last published. Otherwise it waits for your next publish."
                  onChange={(on) => setTrust({ autoAccept: true, autoDeploy: on ? host.bindingId : null }, 'deploy')}
                />
              )}
              {deploysElsewhere && link.policy.autoAccept && (
                // Leaves Auto-deploy off without turning it on here first: what was kept for the old host is let go.
                <button
                  type="button"
                  className="link-btn contributors-keep-off"
                  data-action="keep-off"
                  aria-describedby={nameId}
                  onClick={() => setTrust({ autoAccept: true, autoDeploy: null }, 'trust')}
                >
                  {host ? 'Leave Auto-deploy off' : 'Turn Auto-deploy off'}
                </button>
              )}
            </fieldset>
          )}
        </div>
      )}
    </li>
  );
}

/** A link that no longer works, on one line: who, where it stands, when it ended, and a fresh link where one can be made. */
function EndedRow({
  opening,
  link,
  busy,
  run,
  copyMade,
  writers
}: {
  opening: string;
  link: ContributorLink;
  busy: boolean;
  run: Run;
  copyMade: (ref: { grantId: string; generation: number }, name: string) => Promise<unknown>;
  writers: Array<{ name: string; autoAccept: boolean }>;
}) {
  const uid = useId();
  const state = STATE_WORDS[link.state];
  const reissue = askReissue(opening, link, run, copyMade, writers);
  return (
    <li className="contributors-row ended" data-grant={link.grantId}>
      <div className="contributors-head">
        <strong className="contributors-name" id={`${uid}-name`}>
          {link.name}
        </strong>
        <span className="contributors-role">{ROLE_LABELS[link.role]}</span>
        <span className={`badge ${state.tone}`}>{link.revokePending ? 'Revoked, telling the relay' : state.label}</span>
        {link.state === 'expired' && <span className="contributors-when">{day(link.expiresAt)}</span>}
        <span className="grow" />
        {/* An Editor's link with nothing to write only ever reviewed through the writer's: a fresh one would do nothing. */}
        {!link.revokePending && link.assignments.length > 0 && (
          <span className="contributors-actions">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              data-action="fresh"
              disabled={busy}
              aria-describedby={`${uid}-name`}
              onClick={() => void reissue()}
            >
              <RefreshCw aria-hidden="true" /> Fresh link
            </button>
          </span>
        )}
      </div>
    </li>
  );
}

/** What a target is called in the form's list. */
function targetLabel(t: InviteTarget, targets: ContributorTargets): string {
  switch (t.kind) {
    case 'collection':
      return `New entries in ${targets.collections.find((c) => c.id === t.collectionId)?.name ?? t.collectionId}`;
    case 'entry': {
      const c = targets.collections.find((x) => x.id === t.collectionId);
      return `Revise “${c?.entries.find((e) => e.id === t.entryId)?.title ?? t.entryId}” in ${c?.name ?? t.collectionId}`;
    }
    case 'new-page':
      return `A new page: ${t.title}`;
    case 'prose-page':
      return `The text of ${targets.prosePages.find((p) => p.id === t.pageId)?.title ?? t.pageId}`;
    case 'page-copy':
      return `The copy of ${targets.copyPages.find((p) => p.id === t.pageId)?.title ?? t.pageId}`;
  }
}

const NEW_PAGE = 'new-page';

/** Every existing thing the project offers a writer, as the list of choices names it. */
function offerable(targets: ContributorTargets): InviteTarget[] {
  return [
    ...targets.collections.map((c): InviteTarget => ({ kind: 'collection', collectionId: c.id })),
    ...targets.collections.flatMap((c) => c.entries.map((e): InviteTarget => ({ kind: 'entry', collectionId: c.id, entryId: e.id }))),
    ...targets.prosePages.map((p): InviteTarget => ({ kind: 'prose-page', pageId: p.id })),
    ...targets.copyPages.map((p): InviteTarget => ({ kind: 'page-copy', pageId: p.id }))
  ];
}

const things = (n: number) => (n === 1 ? '1 thing to write' : `${n} things to write`);

/**
 * What a link gives, by kind, for the summary beside Make link (#5959): one thing by its name, more as the
 * collections they write new entries in, how many entries and pages they revise and how many pages they make, so the scope is checked
 * and not only counted.
 */
function scopeWords(asked: InviteTarget[], targets: ContributorTargets): string {
  if (asked.length === 1) return targetLabel(asked[0], targets);
  const collections = asked.flatMap((t) =>
    t.kind === 'collection' ? [{ name: targets.collections.find((c) => c.id === t.collectionId)?.name ?? t.collectionId }] : []
  );
  const entries = asked.filter((t) => t.kind === 'entry').length;
  const made = asked.filter((t) => t.kind === 'new-page').length;
  const pages = asked.filter((t) => t.kind === 'prose-page' || t.kind === 'page-copy').length;
  const parts = [
    collections.length ? `New entries in ${names(collections)}` : '',
    entries ? `${entries === 1 ? '1 entry' : `${entries} entries`} to revise` : '',
    pages ? `${pages === 1 ? '1 page' : `${pages} pages`} to revise` : '',
    made ? (made === 1 ? '1 new page' : `${made} new pages`) : ''
  ].filter(Boolean);
  const said = parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!.replace(/^New/, 'new')}`;
  return said ?? things(asked.length);
}

function NewLinkForm({
  opening,
  host,
  room,
  collectionId,
  opener,
  onCancel,
  onCreated
}: {
  opening: string;
  host: ContributorHost | null;
  room: number;
  collectionId?: string;
  opener: HTMLElement | null;
  onCancel: () => void;
  onCreated: (ref: { grantId: string; generation: number }, name: string) => Promise<void>;
}) {
  const uid = useId();
  const [targets, setTargets] = useState<ContributorTargets | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<GrantRole>('contributor');
  const [chosen, setChosen] = useState<InviteTarget[]>([]);
  const [adding, setAdding] = useState('');
  const [pageTitle, setPageTitle] = useState('');
  const [authorId, setAuthorId] = useState('');
  const [days, setDays] = useState<InviteWindow>(DEFAULT_INVITE_WINDOW);
  const [photos, setPhotos] = useState(false);
  const [instructions, setInstructions] = useState('');
  /** An Editor who reviews the writer's work first (#4345): a second link, made with this one. */
  const [reviewer, setReviewer] = useState('');
  const [autoAccept, setAutoAccept] = useState(false);
  /** The host Auto-deploy was turned on for: on only while it is the host the project publishes to now. */
  const [deployTo, setDeployTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const chosenList = useRef<HTMLUListElement>(null);
  const inset = useRef<HTMLDivElement>(null);
  const collectionName = useStore((st) =>
    collectionId && st.snapshot && Object.hasOwn(st.snapshot.state.collections, collectionId)
      ? st.snapshot.state.collections[collectionId].settings.name
      : null
  );
  const autoDeploy = !!host && deployTo === host.bindingId;

  useEffect(() => {
    let live = true;
    void api.project
      .editorialTargets(opening)
      .catch((e: unknown) => ({ ok: false as const, message: (e as Error).message }))
      .then((r) => {
        if (!live) return;
        if (!r.ok) return setProblem(r.message);
        setTargets(r.value);
        if (collectionId && r.value.collections.some((c) => c.id === collectionId)) setChosen([{ kind: 'collection', collectionId }]);
        // The fields arrive after the dialog took focus: the name takes it, unless the owner has moved it on since.
        requestAnimationFrame(() => {
          const at = document.activeElement;
          if (live && nameField.current && (!at || at === document.body || at.closest('.modal-foot'))) nameField.current.focus();
        });
      });
    return () => {
      live = false;
    };
  }, [opening, collectionId]);

  // The same target as the main process judges it: a new page by its title, whatever its case and spaces.
  const key = (t: InviteTarget) => targetKey(t);
  const add = (value: string) => {
    // A new page's title typed and not added yet is added now, not lost to the next choice.
    // Back to the list's own prompt is a step back: a half-typed title is put away, not added.
    const base = value ? withPage(chosen) : chosen;
    if (adding === NEW_PAGE) setPageTitle('');
    setAdding('');
    const t = value && value !== NEW_PAGE ? targets && offerable(targets).find((x) => key(x) === value) : null;
    const next = t && base.length < MAX_ASSIGNMENTS_PER_GRANT && !base.some((c) => key(c) === key(t)) ? [...base, t] : base;
    if (next !== chosen) setChosen(next);
    if (value === NEW_PAGE) setAdding(value);
    // The last place taken disables the choices: focus stays in the list rather than dropping to the page.
    else if (next.length >= MAX_ASSIGNMENTS_PER_GRANT) requestAnimationFrame(backToChoices);
  };
  /** Put the new page's title away without adding it, and go back to the choices. */
  const dropPage = () => {
    setPageTitle('');
    setAdding('');
    requestAnimationFrame(backToChoices);
  };
  /** Focus back on the choices, or on the last thing chosen when the choices are full and cannot take it. */
  const backToChoices = () => {
    const p = picker.current;
    (p && !p.disabled ? p : chosenList.current?.querySelector<HTMLElement>('li:last-child button'))?.focus();
  };
  /** The new page typed, with what is chosen: what is chosen as it is when there is none, or it is there already. */
  const withPage = (from: InviteTarget[]): InviteTarget[] => {
    const title = adding === NEW_PAGE ? pageTitle.trim() : '';
    if (!title) return from;
    const t: InviteTarget = { kind: 'new-page', title };
    return from.some((c) => key(c) === key(t)) || from.length >= MAX_ASSIGNMENTS_PER_GRANT ? from : [...from, t];
  };
  // A title typed and not added yet takes a place too.
  const full = withPage(chosen).length >= MAX_ASSIGNMENTS_PER_GRANT;
  const addPage = () => {
    if (!pageTitle.trim()) return;
    setChosen(withPage(chosen));
    setPageTitle('');
    setAdding('');
    // The title field goes with it: focus returns to the list of choices, for the next one.
    requestAnimationFrame(backToChoices);
  };
  /** Take one off the list, and keep focus in it: on the next one's Remove, else the one before, else the choices. */
  const remove = (t: InviteTarget) => {
    const at = chosen.findIndex((c) => key(c) === key(t));
    setChosen(chosen.filter((c) => key(c) !== key(t)));
    requestAnimationFrame(() => {
      const buttons = chosenList.current?.querySelectorAll<HTMLButtonElement>('button') ?? [];
      (buttons[at] ?? buttons[at - 1] ?? picker.current)?.focus();
    });
  };

  const trusted = role !== 'contributor';
  const asked = withPage(chosen);
  const editorName = role !== 'editor' ? reviewer.trim() : '';
  const pairing = !!editorName;
  const who = name.trim();
  // A writer with an Editor takes two links' room.
  const ready = !!who && asked.length > 0 && room >= (pairing ? 2 : 1) && !busy;
  const create = async () => {
    if (!ready) return;
    setBusy(true);
    const ref = await ask(
      api.project.editorialIssue(opening, {
        name: who,
        role,
        authorId: authorId || null,
        days,
        allowAttachments: photos,
        // A page title typed and not yet added is one of them: it is never lost.
        targets: asked,
        instructions,
        trust: { autoAccept: trusted && autoAccept, autoDeploy: trusted && autoAccept && autoDeploy && host ? host.bindingId : null },
        reviewer: pairing ? { name: editorName } : null
      })
    );
    setBusy(false);
    if (ref) await onCreated(ref.value, who);
  };

  const writer = who || 'this writer';
  // The Editor's own link starts at Review before applying: what they accept waits for the owner.
  const work = handlingWords({
    role,
    autoAccept: trusted && autoAccept,
    deployTo: trusted && autoAccept && autoDeploy && host ? host.label : null,
    reviewer: pairing ? { name: editorName, autoAccept: false, deployTo: null } : null
  });
  const missing = [!who && 'who it is for', !asked.length && 'something to write'].filter(Boolean) as string[];
  const roomWords =
    room < 1
      ? 'This project has no room for another link. Revoke one in the list first.'
      : pairing && room < 2
        ? 'There is room for only one more link, and an Editor’s takes a second. Revoke one to make room for both.'
        : null;
  const summaryId = `${uid}-summary`;
  const offered = (t: InviteTarget) => !chosen.some((c) => key(c) === key(t));
  const authorName = targets?.authors.find((a) => a.id === authorId)?.name;
  return (
    <Modal
      title="New contributor link"
      icon={<Link2 />}
      onClose={onCancel}
      opener={opener}
      closeLabel="Back"
      wide
      busy={busy}
      footer={
        <>
          {/* What the link will give, said where it is made, so it is checked as it is copied (#5959). */}
          <div className="contributors-summary grow" id={summaryId}>
            {targets && missing.length > 0 ? (
              room < 1 ? (
                <p className="contributors-summary-line contributors-warn" role="status">
                  {roomWords}
                </p>
              ) : (
                <p className="contributors-summary-line muted">To make the link, add {missing.join(' and ')}.</p>
              )
            ) : targets ? (
              <>
                <p className="contributors-summary-line contributors-summary-head">
                  <strong>{who}</strong>
                  <span className="sr-only">, </span>
                  <Facts className="muted">
                    {ROLE_LABELS[role]}
                    {scopeWords(asked, targets)}
                    {`${WINDOW_LABELS[days]} once opened`}
                    {photos ? 'Can attach photos' : 'No photos'}
                    {authorName ? `Credited to ${authorName}` : ''}
                  </Facts>
                  <span className="sr-only">.</span>
                </p>
                <p className={`contributors-summary-line${work.warn ? ' contributors-warn' : ''}`}>{work.text}.</p>
                {pairing && !roomWords && (
                  <p className="contributors-summary-line muted">
                    Making it copies {who}’s link. {editorName}’s waits in the list, with its own Copy link.
                  </p>
                )}
                {roomWords && (
                  <p className="contributors-summary-line contributors-warn" role="status">
                    {roomWords}
                  </p>
                )}
              </>
            ) : null}
          </div>
          <span className="contributors-foot-actions">
            <button type="button" className="btn" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={!ready} aria-describedby={summaryId}>
              {busy ? <Spinner decorative /> : <Link2 aria-hidden="true" />} Make link and copy it
            </button>
          </span>
        </>
      }
    >
      {problem ? (
        <p className="contributors-error" role="alert">
          {problem}
        </p>
      ) : !targets ? (
        <div className="contributors-loading">
          <Spinner />
        </div>
      ) : (
        <fieldset className="contributors-form" disabled={busy || room < 1}>
          {collectionId && !targets.collections.some((c) => c.id === collectionId) && (
            <p className="muted">
              New entries in {collectionName ?? 'that collection'} cannot be given to a writer. Choose something else they can write.
            </p>
          )}
          <section className="contributors-section" aria-labelledby={`${uid}-who`}>
            <h3 className="contributors-section-title" id={`${uid}-who`}>
              Who
            </h3>
            <div className="contributors-cols">
              <Field label="Who it is for" controlId={`${uid}-name`} hint="They see it too, as the name of their link.">
                <input
                  ref={nameField}
                  id={`${uid}-name`}
                  className="input"
                  value={name}
                  maxLength={200}
                  placeholder="Sam Rivers"
                  onChange={(e) => setName(e.target.value)}
                  data-autofocus
                />
              </Field>
              <Field label="Role" hint={ROLE_HINTS[role]}>
                <Segmented
                  radio
                  full
                  label="Role"
                  value={role}
                  options={(['contributor', 'author', 'editor'] as const).map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
                  onChange={(r) => {
                    setRole(r);
                    if (r === 'contributor') {
                      setAutoAccept(false);
                      setDeployTo(null);
                    }
                  }}
                />
              </Field>
            </div>
          </section>
          <section className="contributors-section" aria-labelledby={`${uid}-what`}>
            <h3 className="contributors-section-title" id={`${uid}-what`}>
              Their brief
            </h3>
            <Field label="What they can write" controlId={`${uid}-add`}>
              <select
                ref={picker}
                id={`${uid}-add`}
                className="select"
                value={adding}
                disabled={full}
                onChange={(e) => add(e.target.value)}
              >
                <option value="">
                  {full
                    ? 'A link can give at most 32 things to write'
                    : chosen.length
                      ? 'Add something else…'
                      : 'Choose what they can write…'}
                </option>
                {targets.collections.some((c) => offered({ kind: 'collection', collectionId: c.id })) && (
                  <optgroup label="New entries">
                    {targets.collections.map((c) => {
                      const t: InviteTarget = { kind: 'collection', collectionId: c.id };
                      return offered(t) ? (
                        <option key={c.id} value={key(t)}>
                          New entries in {c.name}
                        </option>
                      ) : null;
                    })}
                  </optgroup>
                )}
                {targets.collections
                  .filter((c) => c.entries.some((e) => offered({ kind: 'entry', collectionId: c.id, entryId: e.id })))
                  .map((c) => (
                    <optgroup key={c.id} label={`Revise an entry in ${c.name}`}>
                      {c.entries.map((e) => {
                        const t: InviteTarget = { kind: 'entry', collectionId: c.id, entryId: e.id };
                        return offered(t) ? (
                          <option key={e.id} value={key(t)}>
                            {e.title}
                          </option>
                        ) : null;
                      })}
                    </optgroup>
                  ))}
                <optgroup label="Pages">
                  <option value={NEW_PAGE}>A new page, such as a privacy policy…</option>
                  {targets.prosePages.map((p) => {
                    const t: InviteTarget = { kind: 'prose-page', pageId: p.id };
                    return offered(t) ? (
                      <option key={`prose-${p.id}`} value={key(t)}>
                        The text of {p.title}
                      </option>
                    ) : null;
                  })}
                  {targets.copyPages.map((p) => {
                    const t: InviteTarget = { kind: 'page-copy', pageId: p.id };
                    return offered(t) ? (
                      <option key={`copy-${p.id}`} value={key(t)}>
                        The copy of {p.title}, field by field
                      </option>
                    ) : null;
                  })}
                </optgroup>
              </select>
              {adding === NEW_PAGE && (
                <div className="contributors-new-page">
                  <input
                    className="input"
                    aria-label="The new page’s title"
                    placeholder="Privacy policy"
                    value={pageTitle}
                    maxLength={200}
                    autoFocus
                    onChange={(e) => setPageTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addPage();
                      } else if (e.key === 'Escape') {
                        // Escape puts the title away rather than closing the whole form (the dialog leaves a handled key alone).
                        e.preventDefault();
                        dropPage();
                      }
                    }}
                  />
                  <button type="button" className="btn" disabled={!pageTitle.trim()} onClick={addPage}>
                    Add page
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={dropPage}>
                    Cancel
                  </button>
                </div>
              )}
              {chosen.length > 0 && (
                <ul className={`contributors-chosen${chosen.length > 3 ? ' two' : ''}`} ref={chosenList} aria-label="Chosen to write">
                  {chosen.map((t) => (
                    <li key={key(t)}>
                      <span>{targetLabel(t, targets)}</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        aria-label={`Remove ${targetLabel(t, targets)}`}
                        onClick={() => remove(t)}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Field>
            <div className="contributors-cols">
              <Field label="Note for the writer" controlId={`${uid}-note`} hint="Shown with each thing they write. Optional.">
                <textarea
                  id={`${uid}-note`}
                  className="textarea"
                  rows={2}
                  value={instructions}
                  maxLength={20_000}
                  onChange={(e) => setInstructions(e.target.value)}
                />
              </Field>
              <Field
                label="Credit their posts to"
                controlId={`${uid}-author`}
                hint={
                  targets.authors.length
                    ? 'A site author from Content’s author directory.'
                    : 'The site has no authors yet. Add them in Content.'
                }
              >
                <select
                  id={`${uid}-author`}
                  className="select"
                  value={authorId}
                  disabled={!targets.authors.length}
                  onChange={(e) => setAuthorId(e.target.value)}
                >
                  <option value="">No author</option>
                  {targets.authors.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </section>
          <section className="contributors-section" aria-labelledby={`${uid}-link`}>
            <h3 className="contributors-section-title" id={`${uid}-link`}>
              Their link
            </h3>
            <div className="contributors-cols">
              <Field
                label="Link works for"
                hint="They must open it within a day of it being made. Once opened, it works for the time chosen here."
              >
                <Segmented
                  radio
                  full
                  label="Link works for"
                  value={String(days)}
                  options={INVITE_WINDOWS.map((d) => ({ value: String(d), label: WINDOW_LABELS[d] }))}
                  onChange={(v) => setDays(Number(v) as InviteWindow)}
                />
              </Field>
              <SwitchRow
                checked={photos}
                onChange={setPhotos}
                label="Let them attach photos"
                hint="Up to 8 JPEG, PNG or WebP photos each time they send something. Photos are checked and cleaned before you see them."
              />
            </div>
          </section>
          <section className="contributors-section" aria-labelledby={`${uid}-review`}>
            <h3 className="contributors-section-title" id={`${uid}-review`}>
              {trusted && host ? 'Review and publishing' : 'Review'}
            </h3>
            <div className="contributors-cols">
              {role === 'editor' && (
                <p className="contributors-statement">
                  No other Editor reviews an Editor’s own work. To have an Editor review a writer, name one on that writer’s link: they get
                  a link of their own for it.
                </p>
              )}
              {role !== 'editor' && (
                <Field
                  label="Ask an Editor to review"
                  controlId={`${uid}-reviewer`}
                  hint={
                    trusted && autoAccept
                      ? `Optional. They get a link of their own to read what ${writer} sends. With Auto-accept on, it can be applied before they read it.`
                      : `Optional. They get a link of their own to read what ${writer} sends and recommend what to do. You still decide.`
                  }
                >
                  <input
                    id={`${uid}-reviewer`}
                    className="input"
                    value={reviewer}
                    maxLength={200}
                    placeholder="The Editor’s name"
                    onChange={(e) => setReviewer(e.target.value)}
                  />
                </Field>
              )}
              {trusted ? (
                <Field
                  label="Their work"
                  hint={
                    autoAccept
                      ? `Applied as soon as SiteOrigin Studio receives it, when nothing else changed the same place${pairing ? `, before ${editorName} reads it` : ''}. ${pairing ? `Anything else waits: ${editorName} recommends what to do, then you decide.` : 'Anything else waits for your review.'}`
                      : pairing
                        ? `Waits for you. ${editorName} reads it first and recommends what to do.`
                        : 'Waits for you to review it.'
                  }
                >
                  <Segmented
                    radio
                    full
                    label="Their work"
                    value={autoAccept ? 'auto' : 'review'}
                    options={[
                      { value: 'review', label: 'Review before applying' },
                      { value: 'auto', label: 'Auto-accept' }
                    ]}
                    onChange={(v) => {
                      setAutoAccept(v === 'auto');
                      if (v !== 'auto') setDeployTo(null);
                      // Auto-deploy appears under it: bring it into view, so the choice it opens is seen.
                      else requestAnimationFrame(() => inset.current?.scrollIntoView({ block: 'nearest' }));
                    }}
                  />
                </Field>
              ) : (
                <p className="contributors-statement">
                  {pairing
                    ? `${editorName} reads what ${writer} sends and recommends what to do. Nothing is applied until you accept it.`
                    : `You review everything ${writer} sends. Nothing is applied until you accept it.`}
                </p>
              )}
            </div>
            {trusted && autoAccept && host && (
              <div className="contributors-inset" ref={inset}>
                <SwitchRow
                  checked={autoDeploy}
                  onChange={(on) => setDeployTo(on ? host.bindingId : null)}
                  label={`Auto-deploy to ${host.label}`}
                  hint="Only when the site has no other changes and what is live is exactly what SiteOrigin Studio last published. Otherwise it waits for your next publish."
                />
              </div>
            )}
            <p className="muted contributors-closed">{CLOSED_COPY}</p>
          </section>
        </fieldset>
      )}
    </Modal>
  );
}
