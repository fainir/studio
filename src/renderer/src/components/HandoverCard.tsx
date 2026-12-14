/**
 * The welcome card for a handed-over project (#2406, #5930): the note its author left for whoever opens it next, shown
 * once on this computer when the project opens (useHandoverWelcome), again whenever asked from Welcome note in the
 * status bar, the Project menu or the command menu, and as a preview from Site settings' Project group (#2897), where
 * the note is written. The site's name leads, then the author's own words as they wrote them, then what can be changed
 * here (the design lock, Content mode #2403), then one way in: Start editing. Connecting an AI provider and publishing
 * to where the note says the site is published (#3070), or with no such place exporting it, stay offered, quietly.
 */
import { type ReactNode, useEffect, useRef } from 'react';
import { Bot, Download, Handshake, Lock, PencilLine, ShieldCheck, Upload } from 'lucide-react';
import { handoverNote, handoverPublication } from '@shared/handover-note';
import { HOSTING_KIND_LABELS, HOSTING_PROVIDER_LABELS } from '@shared/hosting';
import { dismissToast, getState, saveLocal, setState, toastWithId, useStore } from '../store';
import { handoverCardOnOpen, markHandoverDocSeen } from '../lib/handover-seen';
import { isRemoteOpening } from '@shared/remote-snapshot';
import { openProjectSettings } from '../lib/site-settings';
import { contentMode } from '../lib/content-mode';
import { authorSnapshot } from '../lib/view-as-snapshot';
import { selectPage } from '../lib/actions';
import { Modal } from './ui';
import { Tooltip } from './Tooltip';
import './HandoverCard.css';

/**
 * The tip Start editing leaves on the canvas, while it shows: put away if the note is read again, so the dialog is
 * never read over a tip about the page it covers.
 */
let editTip: number | null = null;

/**
 * The editor the welcome card opens over on arrival, and Start editing leaves the client in: the home page from its
 * top, nothing selected (not the element its author last had selected, kept with the folder), the pages beside it and
 * the Inspector put away until something is picked, which opens it. A Get started list that came with the folder is
 * folded to its heading, unless its author chose otherwise: the note is the client's first steps, and the list is
 * one click away.
 */
function arriveAtHome() {
  const s = getState();
  const st = s.snapshot?.state;
  const home = st?.site.homePageId;
  if (home && st && Object.hasOwn(st.pages, home)) selectPage(home, null);
  const steps = s.firstSteps && s.firstSteps.folded === undefined ? { ...s.firstSteps, folded: true } : null;
  setState({ mode: 'edit', leftTab: 'pages', dockOpen: false, ...(steps ? { firstSteps: steps } : {}) });
  if (steps) saveLocal({ firstSteps: steps });
}

/**
 * Offer each opening's welcome card once (Editor): as the project arrives, or, when a dialog was up then (one opened
 * while it was on its way), once that has closed. A card not shown before the project closes still greets next time.
 */
export function useHandoverWelcome(): void {
  const opening = useStore((s) => s.snapshot?.workspaceKey);
  // Free of every dialog the store keeps: the editor's, Join live session, and why a project was not opened.
  const free = useStore((s) => !s.modal && !s.joinOpen && !s.damagedProject);
  const offered = useRef<string | null>(null);
  useEffect(() => {
    if (!opening || !free || offered.current === opening) return;
    offered.current = opening;
    const snap = getState().snapshot;
    const card = snap ? handoverCardOnOpen(snap, { remote: isRemoteOpening(snap.workspaceKey), dialogOpen: false }) : null;
    if (!card) return;
    // Behind the card is where the client starts, so closing it any way leaves them somewhere that makes sense.
    arriveAtHome();
    setState({ modal: card });
  }, [opening, free]);
}

/** Open the welcome card again, where the client is: their page and selection stay as they are. */
export function showWelcomeNote() {
  const opening = getState().snapshot?.workspaceKey;
  if (!opening) return;
  if (editTip !== null) dismissToast(editTip);
  editTip = null;
  setState({ modal: { kind: 'handover', opening } });
}

/** Whether the project shown has a welcome to read: a note, or where its site is published. */
export function useHasWelcome(): boolean {
  return useStore((s) => {
    const doc = s.snapshot?.state.handover;
    return !!handoverNote(doc).trim() || !!handoverPublication(doc);
  });
}

/** The note as its author wrote it: a paragraph for each run of text between blank lines, single line breaks kept. */
function NoteText({ note }: { note: string }) {
  const paragraphs = note
    .trim()
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter(Boolean);
  return (
    <>
      {paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </>
  );
}

/**
 * One optional tile. Previewed by the note's author it is drawn the same, but as text rather than a button: it shows
 * what the client is offered, and is read out, without leading the author into their own settings.
 */
function Tile({
  icon,
  title,
  detail,
  still,
  held,
  onClick
}: {
  icon: ReactNode;
  title: string;
  detail: ReactNode;
  still: boolean;
  /** Why it can't be used now (a project open read-only), said on the tile. */
  held?: string | null;
  onClick: () => void;
}) {
  const inner = (
    <>
      <span className="ico">{icon}</span>
      <span className="grow">
        <strong>{title}</strong>
        <span>{detail}</span>
      </span>
    </>
  );
  if (still) return <div className="action-card secondary still">{inner}</div>;
  return (
    <Tooltip state={held || undefined}>
      <button className="action-card secondary" disabled={!!held} onClick={onClick}>
        {inner}
      </button>
    </Tooltip>
  );
}

export function HandoverCard() {
  const via = useStore((s) => (s.modal?.kind === 'handover' ? s.modal.via : undefined));
  const preview = via === 'preview';
  const doc = useStore((s) => s.snapshot?.state.handover);
  const note = handoverNote(doc);
  const published = handoverPublication(doc);
  const present = !!note.trim() || !!published;
  const siteName = useStore((s) => s.snapshot?.state.site.name ?? '');
  // The project's own lock, whatever role its author views the editor as (#5206).
  const locked = useStore((s) => contentMode(authorSnapshot(s.snapshot)));
  const providers = useStore((s) => s.providers);
  const chosen = useStore((s) => s.settings?.ai.provider);
  // No AI card while AI features are off (#3385).
  const aiOn = useStore((s) => s.settings?.ai?.enabled !== false);
  // A preview shows the welcome as a client meets it: with no provider of theirs set up yet.
  const connected = !preview && !!providers.find((p) => p.id === chosen)?.configured;
  // Opened read-only (another window has it): nothing can be saved or exported from here, so those wait.
  const readOnly = useStore((s) => s.snapshot?.readOnly?.reason ?? null);
  // Seen once it is on screen, never before: a project left before its card showed (the window minimised meanwhile,
  // say) still greets its owner next time.
  useEffect(() => {
    if (!present) return;
    if (document.visibilityState !== 'hidden') {
      markHandoverDocSeen(doc);
      return;
    }
    const shown = () => {
      if (document.visibilityState === 'hidden') return;
      markHandoverDocSeen(doc);
      document.removeEventListener('visibilitychange', shown);
    };
    document.addEventListener('visibilitychange', shown);
    return () => document.removeEventListener('visibilitychange', shown);
  }, [doc, present]);
  const close = () => setState({ modal: null });
  // Leaving the welcome on arrival, by Start editing, the close button or Escape, leaves the client one tip on the page.
  const leave = () => {
    if (via !== 'arrival' || readOnly) return close();
    setState({ modal: null, mode: 'edit' });
    editTip = toastWithId(locked ? 'Click text or a picture on the page to edit it.' : 'Click anything on the page to edit it.', 'info');
  };
  // The note was cleared while the card was up (History, another window): nothing is left to show.
  useEffect(() => {
    if (!present) close();
  }, [present]);
  if (!present) return null;
  // On arrival the way in; read again later, back to where the client was; previewed, back to the note being written.
  // Opened read-only, there is nothing to start editing: the scope line says why, and Done is the way on.
  const primary =
    via === 'arrival' && !readOnly ? (
      <button className="btn btn-primary" onClick={leave}>
        <PencilLine aria-hidden="true" />
        Start editing
      </button>
    ) : (
      <button className="btn btn-primary" onClick={close}>
        {preview ? 'Back to the note' : 'Done'}
      </button>
    );
  return (
    <Modal
      title={siteName || 'Your website'}
      subtitle={preview ? 'Preview of the welcome your client sees' : 'Welcome note'}
      icon={<Handshake aria-hidden="true" />}
      describedBy="handover-scope"
      onClose={leave}
      footer={
        <>
          {!preview && (
            // Where the note is kept (#2897): the card closes, and Site settings opens at it.
            <button type="button" className="link-btn handover-find" onClick={() => void openProjectSettings('handover')}>
              View in Site settings
            </button>
          )}
          <span className="grow" />
          {primary}
        </>
      }
    >
      <div className="handover-card">
        {/* Reading starts at the top of the note, never at the buttons under it. */}
        <div className="handover-note" role="region" aria-label="Welcome note" tabIndex={-1} data-autofocus>
          {note.trim() ? <NoteText note={note} /> : <p>This project was handed over to you.</p>}
        </div>
        {/* What is safe to change here: the design lock as the client meets it, in the words the Content mode band uses. */}
        <p id="handover-scope" className={`handover-scope${locked && !readOnly ? ' locked' : ''}`}>
          {readOnly ? <Lock aria-hidden="true" /> : locked ? <ShieldCheck aria-hidden="true" /> : <PencilLine aria-hidden="true" />}
          <span>
            {readOnly ? (
              // Held by another window, say: nothing can be changed here yet, whatever the design lock says.
              <>
                <strong>Open to read only.</strong> {readOnly}
              </>
            ) : locked ? (
              <>
                <strong>The design is protected.</strong> You can change the words, pictures, SEO and posts. The layout and styles stay as
                they are.
              </>
            ) : (
              <>
                <strong>You can edit the whole site,</strong> its layout and styles included. Undo reverses any edit.
              </>
            )}
          </span>
        </p>
        {/* Where the site is published, beside the Publish it leads to. */}
        {published && (
          <div className="handover-published" data-testid="handover-published">
            <strong>Where the site is published</strong>
            <span>
              {HOSTING_PROVIDER_LABELS[published.provider]}
              {published.accountName ? `, account ${published.accountName}` : ''},{' '}
              {published.kind === 'site' ? 'site' : HOSTING_KIND_LABELS[published.kind]} {published.siteName}
              {published.url ? (
                <>
                  {' ('}
                  <bdi dir="ltr">{published.url}</bdi>
                  {')'}
                </>
              ) : null}
            </span>
            <span>
              {published.provider === 'web-server'
                ? 'To publish there, choose Publish, then Web server, and enter that server’s details.'
                : `To publish there rather than make a second site, choose Publish, connect ${HOSTING_PROVIDER_LABELS[published.provider]} and choose that site.`}
            </span>
          </div>
        )}
        {/* Optional, and said so. */}
        <div className="handover-extras" role="group" aria-labelledby="handover-extras-label">
          <p className="handover-extras-label" id="handover-extras-label">
            Optional
          </p>
          {aiOn && (
            <Tile
              still={preview}
              icon={<Bot size={16} aria-hidden="true" />}
              title={connected ? 'AI assistant settings' : 'Set up the AI assistant'}
              detail={connected ? 'Ready to use' : 'Ask it to make changes for you'}
              onClick={() => setState({ modal: { kind: 'settings', tab: 'ai' } })}
            />
          )}
          {published ? (
            // Where the note says the site is published (#3070): Publish to web, where that site is chosen, not Export files.
            <Tile
              still={preview}
              held={readOnly}
              icon={<Upload size={16} aria-hidden="true" />}
              title="Publish"
              detail={
                <>
                  To <bdi dir="ltr">{published.url ?? published.siteName}</bdi>
                </>
              }
              onClick={() => setState({ modal: { kind: 'export', tab: 'publish' } })}
            />
          ) : (
            <Tile
              still={preview}
              held={readOnly}
              icon={<Download size={16} aria-hidden="true" />}
              title="Export the site"
              detail="Website files for your web host"
              onClick={() => setState({ modal: { kind: 'export', tab: 'files' } })}
            />
          )}
        </div>
        {/* Where to read it again, said while it is new: read again, the client already knows. */}
        {via && (
          <p className="handover-later">
            To read this again, choose <strong>Welcome note</strong> at the bottom of the window.
          </p>
        )}
      </div>
    </Modal>
  );
}
