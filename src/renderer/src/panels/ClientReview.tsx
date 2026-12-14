import './ClientReview.css';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Camera,
  Check,
  CircleAlert,
  CircleCheck,
  CircleStop,
  CopyPlus,
  FileImage,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Plus,
  Search,
  Trash2,
  TriangleAlert,
  X
} from 'lucide-react';
import type { ProjectState } from '@shared/types';
import {
  DEFAULT_REVIEW_WIDTHS,
  MAX_REVIEW_NOTE,
  MAX_REVIEW_ROUND,
  MAX_REVIEW_WIDTH,
  MIN_REVIEW_WIDTH,
  TABLET_REVIEW_WIDTH,
  editionContents,
  missingPictureWords,
  reviewChoices,
  reviewMissingPictures,
  reviewState,
  reviewWidths,
  type ReviewCaptureStep,
  type ReviewChoice,
  type ReviewDrafts,
  type ReviewEditionManifest,
  type ReviewMissingPicture,
  type ReviewPage,
  type ReviewWidth
} from '@shared/review-edition';
import { publishedState } from '@engine/published-state';
import { draftTarget, publicationPlan, scheduledTarget, type DraftLink } from '@generator/checks';
import { useScheduleTick } from '../lib/schedule-tick';
import { api, confirmDialog, editRunStatus, getState, setState, useStore, withdrawConfirm } from '../store';
import { Facts, Modal, Spinner } from '../components/ui';
import { settleEdits } from '../lib/leave';
import { afterEditsSettle } from '../lib/pending';
import { Tooltip } from '../components/Tooltip';
import { ExportPath } from './ExportPath';

/** What Client review is doing: picturing pages, saving a round as one file, or deleting one. */
export type ReviewBusy = 'capture' | 'save' | 'delete';

/** What the work came to, about the round `editionId` (none: the round being prepared); `stopped` is news, neither a success nor a failure. */
type Outcome = { ok: boolean; message: string; path?: string; editionId?: string; stopped?: boolean; missing?: ReviewMissingPicture[] };

const STOPPED_EARLY = 'The capture was stopped before it began. No round was kept.';

/** How a page is chosen: a published page by its address, a draft by its page's or entry's ID, so a page that changes between the two is chosen again (#1848, #2327). */
const choiceKey = (p: ReviewChoice): string => (p.pageId ? `draft:${p.pageId}` : p.entryId ? `draft-entry:${p.entryId}` : p.route);

/** The pages the author can choose in `state` (#1848): the published site's, and the drafts a review can show. */
const choicesOf = (state: ProjectState): ReviewChoice[] => reviewChoices(state, publishedState(state));

/** The first link of the review of `state` showing the drafts `drafts` to a draft it leaves out, which stops its build as it stops the website's; or null. */
const linkToDraft = (state: ProjectState, drafts: ReviewDrafts): DraftLink | null =>
  publicationPlan(reviewState(state, publishedState(state), drafts).state).draftLinks[0] ?? null;

/** The widths offered as toggles: the defaults, on to start with, and a tablet's. */
const PRESET_WIDTHS: readonly ReviewWidth[] = [DEFAULT_REVIEW_WIDTHS[0], TABLET_REVIEW_WIDTH, DEFAULT_REVIEW_WIDTHS[1]];

/** The question asked before a round is deleted, so it can be taken back. */
const DELETE_QUESTION = 'delete-review-edition';
const REPLACE_QUESTION = 'replace-review-round';

/** A round being prepared, as the author left it: kept while the project stays open, by the opening it belongs to. */
interface PreparedRound {
  chosen: string[];
  widthsOn: number[];
  customWidth: string;
  round: string;
  note: string;
}
const preparedRounds = new Map<string, PreparedRound>();

/** Which view the dialog shows: the round being prepared, or a captured round by its edition ID. */
const NEW_ROUND = 'new';

/**
 * The widths on and the custom one typed (blank for none), widest first, as a capture asks for them; or what is wrong
 * with them.
 */
function chosenWidths(ticked: readonly number[], custom: string): ReviewWidth[] | { error: string } {
  const typed = custom.trim();
  const range = `The custom width must be a whole number of pixels from ${MIN_REVIEW_WIDTH} to ${MAX_REVIEW_WIDTH}.`;
  if (typed && !/^\d+$/.test(typed)) return { error: range };
  const width = Number(typed);
  if (typed && (width < MIN_REVIEW_WIDTH || width > MAX_REVIEW_WIDTH)) return { error: range };
  const asked = [...PRESET_WIDTHS.filter((w) => ticked.includes(w.width)), ...(typed ? [{ label: 'Custom', width }] : [])];
  return reviewWidths(asked.sort((a, b) => b.width - a.width));
}

/** When a round was made: the time today, or the date and time on an earlier day. */
function madeAt(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? `Today, ${time}`
    : `${d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A list said as words: "Desktop, Tablet and Phone". */
const inWords = (items: readonly string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : (items[0] ?? '');

/** A width as it is named: a preset's label (Desktop), or its pixels for a custom one, so two custom widths differ. */
const widthName = (w: ReviewWidth) => (PRESET_WIDTHS.some((p) => p.width === w.width && p.label === w.label) ? w.label : `${w.width} px`);

/** What a round holds, in words: its pages (and drafts among them) and its pictures. */
function editionSummary(m: ReviewEditionManifest): string {
  // A draft shown to the client is said (#1848): the round holds a page the website does not have.
  const drafts = m.routes.filter((p) => p.draft).length;
  const pages = `${plural(m.routes.length, 'page')}${drafts ? ` (${drafts === m.routes.length ? (drafts === 1 ? 'a draft' : 'all drafts') : plural(drafts, 'draft')})` : ''}`;
  const taken = m.captures.filter((c) => c.status === 'captured').length;
  const shots = m.captures.length === taken ? plural(taken, 'picture') : `${taken} of ${m.captures.length} pictures taken`;
  return `${pages}, ${shots}`;
}

/**
 * What a capture is doing now (#1413): building the website, taking one picture (counted as the progress block counts
 * it, picture 4 of 9), or keeping the round, with the pictures a page could not give said as not taken (#5931).
 */
export function captureStatus(p: ReviewCaptureStep | null, stopping: boolean): string {
  if (stopping) return 'Stopping the capture…';
  if (!p || p.phase === 'build') return 'Building the pages for this review…';
  if (p.phase === 'saving')
    return p.missed.length
      ? `Keeping this round: ${p.total - p.missed.length} of ${plural(p.total, 'picture')} taken…`
      : `Keeping this round of ${plural(p.total, 'picture')}…`;
  return `Picture ${p.done + 1} of ${p.total}: ${p.title || p.route} at ${p.label}`;
}

/**
 * Why a new round can't be captured now, or null: capturing builds the website, so it waits on what stops an export
 * (read-only, the AI editing, a project file changed outside, the website tools being set up). Saving a round only
 * reads the project, so it never waits.
 */
function useCaptureHold(): string | null {
  const readOnly = useStore((s) => !!s.snapshot?.readOnly);
  const aiBusy = useStore((s) => !!editRunStatus(s) || !!s.snapshot?.aiBusy);
  const heldBack = useStore(
    (s) => (s.snapshot?.conflicts.length ?? 0) > 0 || !!s.snapshot?.diagnostics.some((d) => d.code === 'CODE_SOURCE_MISSING')
  );
  const tools = useStore((s) => s.runtime.state === 'preparing');
  if (readOnly) return 'This project is read-only, so a new round can’t be captured. Earlier rounds can still be saved.';
  if (heldBack)
    return 'A project file changed outside SiteOrigin Studio. Resolve it in Project health to capture. Earlier rounds can still be saved.';
  if (aiBusy) return 'Capturing waits until the AI has finished editing. Earlier rounds can still be saved.';
  if (tools) return 'Capturing waits until the website tools are set up. Earlier rounds can still be saved.';
  return null;
}

/** Every picture a round does not hold, named, so a partial round is never saved or shared unawares (#1849). */
function MissingPictures({ missing }: { missing: readonly ReviewMissingPicture[] }) {
  if (!missing.length) return null;
  return (
    <ul
      className="client-review-missing"
      aria-label={missing.length === 1 ? 'The picture not taken' : `The ${missing.length} pictures not taken`}
    >
      {missing.map((p, i) => (
        <li key={`${p.route} ${p.width} ${i}`}>
          <TriangleAlert size={12} aria-hidden />
          <span>{missingPictureWords(p)}</span>
        </li>
      ))}
    </ul>
  );
}

/** A page as a row of the pictures table names it: a draft says so first, so a cut title never hides it. */
function PageName({ page, ambiguous }: { page: ReviewPage; ambiguous?: boolean }) {
  return (
    <span className={`client-review-page-name${ambiguous ? ' is-ambiguous' : ''}`} title={page.route}>
      <span className="client-review-page-title">
        {page.draft && <span className="badge client-review-draft">Draft</span>}
        <span dir="auto">{page.title || page.route}</span>
      </span>
      <span className="client-review-route" dir="ltr">
        {page.route}
      </span>
    </span>
  );
}

/**
 * What one cell of the pictures table holds: a picture the round will take (planned, before Capture), one waiting its
 * turn, being taken, taken, or not taken (and why). A planned picture is drawn as a picture, never as a box to tick, and
 * a check is kept for a picture taken.
 */
type Cell = { kind: 'planned' } | { kind: 'pending' } | { kind: 'current' } | { kind: 'taken' } | { kind: 'missing'; why: string };

function PictureCell({ cell }: { cell: Cell }) {
  switch (cell.kind) {
    case 'planned':
    case 'pending':
      return (
        <span className={`client-review-cell is-${cell.kind}`}>
          <ImageIcon aria-hidden />
          <span className="sr-only">{cell.kind === 'planned' ? 'To be pictured' : 'Waiting to be pictured'}</span>
        </span>
      );
    case 'current':
      return (
        <span className="client-review-cell is-current">
          <Spinner decorative />
          <span className="sr-only">Being pictured</span>
        </span>
      );
    case 'taken':
      return (
        <span className="client-review-cell is-taken">
          <Check aria-hidden />
          <span className="sr-only">Pictured</span>
        </span>
      );
    case 'missing':
      return (
        <Tooltip label={cell.why}>
          <span className="client-review-cell is-missing" tabIndex={0}>
            <TriangleAlert aria-hidden />
            <span className="sr-only">Not taken: {cell.why}</span>
          </span>
        </Tooltip>
      );
  }
}

/**
 * The pictures of a round as a table (#5931): a row for each page, a column for each width, so the pages, the widths and
 * the pictures they make read as one thing. The round being prepared shows each picture to be taken (and, while it is
 * captured, those taken so far); a captured round, each one taken or not.
 */
function PicturesTable({
  caption,
  pages,
  widths,
  cell,
  remove
}: {
  caption: string;
  pages: readonly ReviewPage[];
  widths: readonly ReviewWidth[];
  cell: (page: number, width: number) => Cell;
  /** Each row's remove control; null keeps the column (empty) so the table holds still while it captures. */
  remove?: ((page: number) => ReactNode) | null;
}) {
  return (
    <table className="client-review-table">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className="client-review-table-page">
            Page
          </th>
          {widths.map((w) => (
            <th scope="col" key={w.width} className="client-review-table-width">
              <span>{PRESET_WIDTHS.some((p) => p.width === w.width && p.label === w.label) ? w.label : 'Custom'}</span>
              <span className="client-review-px">{w.width} px</span>
            </th>
          ))}
          {remove !== undefined && (
            <th scope="col" className="client-review-table-remove">
              <span className="sr-only">Remove</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {pages.map((p, i) => (
          <tr key={`${p.route} ${i}`}>
            <th scope="row">
              {/* A title another page in the round shares keeps its address in the compact table too. */}
              <PageName page={p} ambiguous={pages.some((o, j) => j !== i && (o.title || o.route) === (p.title || p.route))} />
            </th>
            {widths.map((w, j) => (
              <td key={w.width}>
                <PictureCell cell={cell(i, j)} />
              </td>
            ))}
            {remove !== undefined && (
              <td className="client-review-table-remove">
                {remove ? remove(i) : <span className="client-review-remove-slot" aria-hidden />}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Client review (#1133, #1134, #5931): rounds of pictures of chosen pages at chosen widths, each kept in the project as
 * a dated edition with a reference, and any of them saved as one HTML file a client opens with no SiteOrigin Studio,
 * server or network. Its own dialog, as Share's other ways are: the rounds on the left, newest first after New round;
 * on the right, the round being prepared (pages to choose beside the round's pictures, widths, name and note) or the
 * round chosen (its pictures, note and reference, and the ways to save, reuse or delete it). Capturing builds the
 * website, so it waits on what stops an export; saving a round only reads the project and is always offered. A round
 * can be deleted, once the author confirms it, unless the project is read-only.
 */
export function ClientReviewDialog({ opening, opener }: { opening: string; opener?: HTMLElement | null }) {
  const state = useStore((s) => (s.snapshot?.workspaceKey === opening ? s.snapshot.state : null));
  const readOnly = useStore((s) => !!s.snapshot?.readOnly);
  const hold = useCaptureHold();
  const [busy, setBusy] = useState<ReviewBusy | null>(null);
  const [view, setView] = useState<string>(NEW_ROUND);
  // Again once a scheduled entry's time comes (#5504): it is a draft here no longer, and a link to it stops nothing.
  const scheduleTick = useScheduleTick();
  const pages = useMemo(() => (state ? choicesOf(state) : []), [state, scheduleTick]);
  // Chosen by choiceKey: a draft only when the author ticks it, never by default.
  const firstChoice = () => [pages.find((p) => p.route === '/') ?? pages.find((p) => !p.draft)].flatMap((p) => (p ? [choiceKey(p)] : []));
  // The round being prepared is kept when the dialog closes (Escape, Close, a click outside), for this opening of the
  // project: closing it by accident never loses chosen pages or a long note.
  const [kept] = useState(() => preparedRounds.get(opening));
  const [chosen, setChosen] = useState<string[]>(() => kept?.chosen ?? firstChoice());
  const [widthsOn, setWidthsOn] = useState<number[]>(() => kept?.widthsOn ?? DEFAULT_REVIEW_WIDTHS.map((w) => w.width));
  const [customWidth, setCustomWidth] = useState(kept?.customWidth ?? '');
  // While a width is being typed, a number below the least one is on its way to a valid width, not yet wrong.
  const [typingWidth, setTypingWidth] = useState(false);
  const [round, setRound] = useState(kept?.round ?? '');
  const [note, setNote] = useState(kept?.note ?? '');
  const preparedNow = useRef<PreparedRound | null>(null);
  preparedNow.current = { chosen, widthsOn, customWidth, round, note };
  useEffect(() => () => void (preparedNow.current && preparedRounds.set(opening, preparedNow.current)), [opening]);
  const [query, setQuery] = useState('');
  const [editions, setEditions] = useState<ReviewEditionManifest[] | null>(null);
  // The rounds could not be read: said as such, never as a project with none.
  const [loadFailed, setLoadFailed] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // What the work came to, said once by the one live region that is always there (a note that appears is not reliably read).
  const [announced, setAnnounced] = useState('');
  const railRef = useRef<HTMLElement>(null);
  // Where the capture running from here has got to, and whether the author asked it to stop (#1413).
  const [progress, setProgress] = useState<ReviewCaptureStep | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stoppable, setStoppable] = useState(false);
  const capturing = useRef<string | null>(null);
  const stopAsked = useRef(false);
  useEffect(() => api.on('review:progress', ({ id, ...p }) => id === capturing.current && setProgress(p)), []);
  // An answer for a project no longer open is never shown.
  const key = useRef<string | undefined>(opening);
  const live = useStore((s) => s.snapshot?.workspaceKey);
  key.current = live;
  // Only the latest listing asked for is shown: a slow first one never replaces the one after a capture.
  const asked = useRef(0);
  const load = async (): Promise<ReviewEditionManifest[] | null> => {
    const n = ++asked.current;
    const list = await api.project.reviewEditions().catch(() => null);
    if (key.current !== opening || n !== asked.current) return null;
    // A listing that fails keeps the rounds last read, and says it could not read them.
    if (!Array.isArray(list)) {
      setLoadFailed(true);
      setEditions((e) => e ?? []);
      return null;
    }
    setLoadFailed(false);
    setEditions(list);
    return list;
  };
  useEffect(() => void load(), []);
  // Pages that went away (unpublished, renamed, published from a draft) are no longer chosen.
  const picked = chosen.filter((k) => pages.some((p) => choiceKey(p) === k));
  const pickedPages = picked.flatMap((k) => pages.filter((p) => choiceKey(p) === k));
  const pickedDrafts = {
    pages: pickedPages.flatMap((p) => (p.pageId ? [p.pageId] : [])),
    entries: pickedPages.flatMap((p) => (p.entryId ? [p.entryId] : []))
  };
  const draftsKey = JSON.stringify(pickedDrafts);
  const draftLink = useMemo(() => (state ? linkToDraft(state, pickedDrafts) : null), [state, draftsKey, scheduleTick]);
  const ids = useId();
  const widths = chosenWidths(widthsOn, customWidth);
  // Only a custom width typed can be wrong: no width at all is said as such ("Choose at least one width").
  const widthsError = 'error' in widths && customWidth.trim() ? widths.error : null;
  const typedWidth = customWidth.trim();
  const shownWidthsError =
    widthsError && !(typingWidth && /^\d+$/.test(typedWidth) && Number(typedWidth) < MIN_REVIEW_WIDTH) ? widthsError : null;
  // A custom width being typed (or wrong) never takes the round's other widths away: the table keeps the presets on,
  // and Capture waits until the custom width is right or cleared.
  const presetsOn = chosenWidths(widthsOn, '');
  const roundWidths = 'error' in widths ? ('error' in presetsOn ? [] : presetsOn) : widths;
  const linked = draftLink && state && (draftTarget(state, draftLink)?.title || 'a draft');
  const linkedChoosable =
    !!draftLink &&
    pages.some((p) => (draftLink.pageId ? p.pageId === draftLink.pageId : !!draftLink.entryId && p.entryId === draftLink.entryId));
  useEffect(() => {
    if (picked.length !== chosen.length) setChosen(picked);
  }, [pages]);
  const busyNow = useRef(busy);
  busyNow.current = busy;
  useEffect(
    () => () => {
      withdrawConfirm(DELETE_QUESTION);
      withdrawConfirm(REPLACE_QUESTION);
    },
    []
  );
  // Where focus goes once the work ends, when what had it is gone: the round a capture kept (its rail row), or the row
  // shown after a delete. A save keeps focus on Save; a chooser closed puts it back there.
  const settle = useRef<(() => HTMLElement | null | undefined) | null>(null);
  // Focus moved once React has drawn what it moves to (a row of the pictures table, the page list after reuse).
  const [focusTick, setFocusTick] = useState(0);
  const focusSoon = (target: () => HTMLElement | null | undefined) => {
    settle.current = target;
    setFocusTick((n) => n + 1);
  };
  useEffect(() => {
    if (busy || !settle.current) return;
    const target = settle.current();
    settle.current = null;
    target?.focus();
  }, [busy, outcome, view, editions, focusTick]);
  const railRow = (id: string) => () => railRef.current?.querySelector<HTMLElement>(`[data-round="${CSS.escape(id)}"]`);
  const say = (o: Outcome) => {
    setOutcome(o);
    // Emptied first, so the same words said again (a second save) are a change the live region reads.
    setAnnounced('');
    requestAnimationFrame(() => setAnnounced(o.message));
  };
  const mainRef = useRef<HTMLDivElement>(null);
  // How far a capture has got, said by the live region as it goes: when it starts building, as it reaches each page
  // (not each picture: a long round would queue dozens), and when it stops or is kept. The bar's value is the
  // progress element's own.
  const lastSaid = useRef({ at: 0, route: '' });
  useEffect(() => {
    if (busy !== 'capture') return void (lastSaid.current = { at: 0, route: '' });
    if (stopping) return setAnnounced('Stopping the capture…');
    if (!progress) return;
    if (progress.phase === 'capture') {
      const now = Date.now();
      if (progress.route === lastSaid.current.route || now - lastSaid.current.at < 3000) return;
      lastSaid.current = { at: now, route: progress.route };
    }
    setAnnounced(captureStatus(progress, false));
  }, [busy, progress, stopping]);
  const pictures = pickedPages.length * roundWidths.length;
  // The draft the website links to, chosen with one press from the reason Capture waits.
  const addLinkedDraft = () => {
    const linkedPage =
      draftLink &&
      pages.find((p) => (draftLink.pageId ? p.pageId === draftLink.pageId : !!draftLink.entryId && p.entryId === draftLink.entryId));
    if (linkedPage) setChosen((c) => (c.includes(choiceKey(linkedPage)) ? c : [...c, choiceKey(linkedPage)]));
  };
  const cannot = !!hold || !!draftLink || !!widthsError || !roundWidths.length;
  const locked = !!busy;

  const capture = async () => {
    if (busy || cannot || !picked.length || 'error' in widths) return;
    const words = { ...(round.trim() ? { round: round.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) };
    const routes = pickedPages.map((p) => p.route);
    const { pages: drafts, entries: draftEntries } = pickedDrafts;
    const designSeen = getState().snapshot?.designPuts;
    setBusy('capture');
    setOutcome(null);
    setProgress(null);
    setStopping(false);
    setStoppable(true);
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    capturing.current = id;
    stopAsked.current = false;
    try {
      const started = await afterEditsSettle(
        () => settleEdits(),
        async () => {
          const now = getState().snapshot;
          if (!now || now.workspaceKey !== opening) return null;
          if (stopAsked.current) return { ok: false as const, stopped: true as const, message: STOPPED_EARLY };
          // The saved edits may have taken a chosen page away, or changed whether it is a draft.
          const fresh = choicesOf(now.state);
          const lost = pickedPages.find((c) => !fresh.some((p) => choiceKey(p) === choiceKey(c) && p.route === c.route));
          if (lost)
            return {
              ok: false as const,
              message:
                lost.draft || fresh.some((p) => p.route === lost.route)
                  ? 'The pages to capture changed. Check them, then capture again.'
                  : `The website no longer has a page at ${lost.route}. Check the pages to capture, then capture again.`
            };
          return await api.project.captureReviewEdition({
            routes,
            widths,
            ...words,
            id,
            ...(designSeen !== undefined ? { designSeen } : {}),
            ...(drafts.length ? { drafts } : {}),
            ...(draftEntries.length ? { draftEntries } : {})
          });
        }
      );
      if (key.current !== opening) return;
      setStoppable(false);
      if (!started.ok && stopAsked.current)
        return say({ ok: false, stopped: true, message: `${STOPPED_EARLY} A change isn’t saved yet. ${started.problems.join(' ')}` });
      if (!started.ok)
        return say({ ok: false, message: `The pages were not captured, because a change isn’t saved yet. ${started.problems.join(' ')}` });
      const r = started.value;
      if (!r) return;
      if (!r.ok) return say({ ok: false, message: r.message, stopped: !!r.stopped });
      // The round is captured and shown from what the capture returned, so a listing that then fails never hides it.
      // New round starts afresh (Home, the default widths); Use for a new round is the way to build on this one.
      setRound('');
      setNote('');
      setChosen(firstChoice());
      setWidthsOn(DEFAULT_REVIEW_WIDTHS.map((w) => w.width));
      setCustomWidth('');
      setQuery('');
      setEditions((list) => [r.edition, ...(list ?? []).filter((e) => e.editionId !== r.edition.editionId)]);
      void load();
      setView(r.edition.editionId);
      settle.current = railRow(r.edition.editionId);
      say({ ok: true, message: r.message, editionId: r.edition.editionId, missing: reviewMissingPictures(r.edition) });
    } catch (e) {
      say({ ok: false, message: `The pages were not captured: ${(e as Error).message}` });
    } finally {
      capturing.current = null;
      setProgress(null);
      setStopping(false);
      setStoppable(false);
      setBusy(null);
    }
  };

  // Asked of the main process by this capture's ID, so a capture of another editor (one since reloaded) goes on.
  const stop = () => {
    const id = capturing.current;
    if (busy !== 'capture' || !stoppable || stopping || !id) return;
    setStopping(true);
    stopAsked.current = true;
    void api.project.stopReviewCapture(id).catch(() => setStopping(false));
  };

  const save = async (m: ReviewEditionManifest, button: HTMLButtonElement) => {
    if (busy) return;
    setBusy('save');
    try {
      const r = await api.project.exportReviewSheet(m.editionId);
      if (key.current !== opening) return;
      // A partial round says again, once saved, which pictures its file shows in their place.
      // Said with the round's own name, so a file saved from an earlier round is never taken for the latest.
      if (r.ok)
        say({
          ok: true,
          message: `Saved ${m.round ? `“${m.round}”` : `the round of ${madeAt(m.createdAt).replace(/^Today/, 'today')}`} as one file.`,
          path: r.path,
          editionId: m.editionId,
          missing: reviewMissingPictures(m)
        });
      else if (r.message) say({ ok: false, message: r.message, editionId: m.editionId });
      // The chooser was closed: back where the author was.
      else settle.current = () => button;
    } catch (e) {
      say({ ok: false, message: `The review pages were not saved: ${(e as Error).message}`, editionId: m.editionId });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (m: ReviewEditionManifest) => {
    if (busy || readOnly) return;
    const made = madeAt(m.createdAt);
    const confirmed = await confirmDialog({
      key: DELETE_QUESTION,
      title: 'Delete this round?',
      body: 'Its pictures are removed from the project.',
      subject: m.round ?? made,
      subjectNote: `${editionContents(m)}, ${editionSummary(m)}, made ${made.replace(/^Today/, 'today')}, reference ${m.editionId}`,
      details: [
        { kind: 'keep', text: 'Review files already saved from it stay where they are.' },
        { kind: 'final', text: 'This can’t be undone.' }
      ],
      confirmLabel: 'Delete round',
      tone: 'danger',
      icon: 'delete'
    });
    const now = getState().snapshot;
    if (!confirmed || !now || now.workspaceKey !== opening || now.readOnly || busyNow.current) return;
    setBusy('delete');
    setOutcome(null);
    try {
      const r = await api.project.deleteReviewEdition(m.editionId, opening);
      if (key.current !== opening) return;
      // Gone from the rail at once when deleted (or already gone), then read again; a listing that fails keeps that.
      const left = (editions ?? []).filter((e) => e.editionId !== m.editionId);
      if (r.ok) setEditions(left);
      const list = (await load()) ?? (r.ok ? left : (editions ?? []));
      // The round now in its place in the rail, or New round when it was the last.
      const at = editions?.findIndex((e) => e.editionId === m.editionId) ?? -1;
      const next = list[Math.min(Math.max(at, 0), list.length - 1)];
      setView(next ? next.editionId : NEW_ROUND);
      settle.current = next ? railRow(next.editionId) : () => railRef.current?.querySelector<HTMLElement>('.client-review-new');
      say({ ok: r.ok, message: r.message, ...(next ? { editionId: next.editionId } : {}) });
    } catch (e) {
      say({ ok: false, message: `The round was not deleted: ${(e as Error).message}`, editionId: m.editionId });
    } finally {
      setBusy(null);
    }
  };

  /** A captured round's pages and widths, chosen again for a new round: its name and note are its own. */
  // What the author has done to the round being prepared: a name, a note, or pages or widths of their own choosing.
  const preparing =
    !!round.trim() ||
    !!note.trim() ||
    !!customWidth.trim() ||
    picked.join('\n') !== firstChoice().join('\n') ||
    [...widthsOn].sort().join() !==
      DEFAULT_REVIEW_WIDTHS.map((w) => w.width)
        .sort()
        .join();
  const reuse = async (m: ReviewEditionManifest) => {
    if (busy) return;
    if (
      preparing &&
      !(await confirmDialog({
        key: REPLACE_QUESTION,
        title: 'Replace the round you are preparing?',
        body: 'Its pages, widths, name and note give way to this round’s pages and widths.',
        subject: m.round ?? madeAt(m.createdAt),
        confirmLabel: 'Replace',
        icon: 'replace'
      }))
    )
      return;
    // A draft that round showed is chosen again when it is the same draft (the author chose it then); a page published
    // then and a draft now, or another draft at the same address, is not: a client never sees an unpublished version
    // the author didn't choose to show.
    const now = m.routes.map((r) => ({ was: r, page: pages.find((c) => c.route === r.route) }));
    const sameDraft = (was: ReviewPage, page: ReviewChoice) =>
      (!!was.pageId && page.pageId === was.pageId) || (!!was.entryId && page.entryId === was.entryId);
    const unchosen = ({ was, page }: (typeof now)[number]) => !!page?.draft && (!was.draft || !sameDraft(was, page));
    const madeDraft = now.filter(unchosen).map(({ page }) => page!);
    const keys = now.flatMap((n) => (n.page && !unchosen(n) ? [choiceKey(n.page)] : []));
    setChosen(keys);
    setWidthsOn(PRESET_WIDTHS.filter((p) => m.widths.some((w) => w.width === p.width)).map((p) => p.width));
    // A round prepared here has one custom width at most; one captured another way can hold more, and those are said.
    const customs = m.widths.filter((w) => !PRESET_WIDTHS.some((p) => p.width === w.width));
    setCustomWidth(customs[0] ? String(customs[0].width) : '');
    // A new round of its own: the earlier round's name and note are not carried.
    setRound('');
    setNote('');
    setQuery('');
    setOutcome(null);
    setView(NEW_ROUND);
    focusSoon(
      () =>
        mainRef.current?.querySelector<HTMLElement>('.client-review-page-list input:checked') ??
        mainRef.current?.querySelector<HTMLElement>('.client-review-page-list input')
    );
    const lost = m.routes.length - keys.length - madeDraft.length;
    const said = [
      lost
        ? `${plural(lost, 'page')} of that round ${lost === 1 ? 'is' : 'are'} no longer on the website, so ${lost === 1 ? 'it is' : 'they are'} not chosen.`
        : '',
      madeDraft.length
        ? `${inWords(madeDraft.map((p) => `“${p.title || p.route}”`))} ${madeDraft.length === 1 ? 'is a draft that round didn’t show, so it is' : 'are drafts that round didn’t show, so they are'} not chosen. Choose ${madeDraft.length === 1 ? 'it' : 'them'} to show the draft.`
        : '',
      customs.length > 1
        ? `That round was also taken at ${inWords(customs.slice(1).map((w) => `${w.width} px`))}, which a new round here can’t take with ${customs[0].width} px.`
        : ''
    ].filter(Boolean);
    if (said.length) say({ ok: false, stopped: true, message: said.join(' ') });
  };

  const close = () => !busy && setState({ modal: null });
  const shown = view === NEW_ROUND ? null : (editions?.find((m) => m.editionId === view) ?? null);
  // A round deleted elsewhere (another window, the AI) is no longer shown.
  useEffect(() => {
    if (view !== NEW_ROUND && editions && !shown) setView(NEW_ROUND);
  }, [editions, shown, view]);
  const outcomeHere = outcome && (outcome.editionId ?? NEW_ROUND) === view ? outcome : null;
  // A result shown above what the author scrolled to is brought into view; focus stays on what they used.
  useEffect(() => {
    if (outcomeHere) mainRef.current?.querySelector('.client-review-outcome')?.scrollIntoView({ block: 'nearest' });
  }, [outcomeHere]);

  const outcomeNote = outcomeHere && (
    // A round kept with pictures missing is no plain success: it is said as news, with what is missing.
    // Green is the shared scope's colour (tokens.css): a success is said in a neutral note, with its check.
    <div
      className={`scope-note ${outcomeHere.ok || outcomeHere.stopped ? 'instance' : 'danger'} client-review-outcome${outcomeHere.missing?.length ? ' is-partial' : outcomeHere.ok ? ' is-done' : ''}`}
    >
      {outcomeHere.stopped ? (
        <Info />
      ) : outcomeHere.missing?.length ? (
        <TriangleAlert />
      ) : outcomeHere.ok ? (
        <CircleCheck />
      ) : (
        <CircleAlert />
      )}
      <div className="export-note-body">
        <strong>{outcomeHere.message}</strong>
        {outcomeHere.missing && <MissingPictures missing={outcomeHere.missing} />}
        {outcomeHere.path && (
          <span className="client-review-saved">
            <ExportPath path={outcomeHere.path} id={`${ids}-path`} compact />
            <button
              type="button"
              className="btn btn-sm"
              aria-describedby={`${ids}-path`}
              onClick={() => void api.projects.reveal(outcomeHere.path!)}
            >
              <FolderOpen aria-hidden /> Show in folder
            </button>
          </span>
        )}
      </div>
    </div>
  );

  const q = query.trim().toLowerCase();
  const listed = q ? pages.filter((p) => `${p.title} ${p.route}`.toLowerCase().includes(q)) : pages;
  const hasPublished = pages.some((p) => !p.draft);
  const allPublished = hasPublished && pages.every((p) => p.draft || picked.includes(choiceKey(p)));
  const selectPublished = () => setChosen(pages.filter((p) => !p.draft || picked.includes(choiceKey(p))).map(choiceKey));
  const toggle = (p: ReviewChoice, on: boolean) => setChosen(on ? [...picked, choiceKey(p)] : picked.filter((k) => k !== choiceKey(p)));
  // While capturing, each picture tried so far as taken or not (the capture says which), the one being taken, and those
  // waiting their turn, page by page and width by width.
  const tried = busy === 'capture' && progress && progress.phase !== 'build' ? progress : null;
  const plannedCell = (page: number, width: number): Cell => {
    if (busy !== 'capture') return { kind: 'planned' };
    const at = page * roundWidths.length + width;
    if (tried && (tried.phase === 'saving' || at < tried.done))
      return tried.missed.includes(at)
        ? { kind: 'missing', why: 'Could not be taken. The round says why once it is kept.' }
        : { kind: 'taken' };
    if (tried?.phase === 'capture' && at === tried.done) return { kind: 'current' };
    return { kind: 'pending' };
  };

  const hint =
    busy === 'capture'
      ? null
      : hold
        ? hold
        : shownWidthsError
          ? 'Fix the custom width, or clear it, to capture.'
          : widthsError
            ? 'Finish the custom width, or clear it, to capture.'
            : draftLink
              ? linkedChoosable
                ? `The website links to ${linked}, ${state && draftLink && scheduledTarget(state, draftLink) ? 'a scheduled entry' : 'a draft'} this round leaves out. Choose it too, or change the link, to capture.`
                : `The website links to ${linked}, a draft a review cannot show. Change the link or publish it to capture.`
              : !picked.length
                ? 'Choose at least one page.'
                : !roundWidths.length
                  ? 'Choose at least one width.'
                  : null;

  const composer = (
    <div className="client-review-compose">
      {outcomeNote}
      <div className="client-review-compose-grid">
        <fieldset className="client-review-pages" disabled={locked} aria-describedby={`${ids}-count`}>
          <legend>Pages</legend>
          <div className="client-review-pages-head">
            <span className="client-review-count" id={`${ids}-count`} role="status">
              {q
                ? `${listed.length === 0 ? 'No page' : plural(listed.length, 'page')} found, ${picked.length} chosen`
                : `${picked.length} of ${plural(pages.length, 'page')} chosen`}
            </span>
            {pages.length > 0 && (
              <span className="client-review-bulk">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-disabled={!hasPublished || allPublished || undefined}
                  onClick={() => hasPublished && !allPublished && selectPublished()}
                >
                  Add all published
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-disabled={!picked.length || undefined}
                  onClick={() => setChosen([])}
                >
                  Clear selection
                </button>
              </span>
            )}
          </div>
          {pages.length > 8 && (
            <label className="client-review-search">
              <Search aria-hidden />
              <input
                className="input sm"
                type="search"
                value={query}
                placeholder="Find a page by title or address"
                aria-label="Find a page"
                aria-controls={`${ids}-list`}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))}
              />
              {query && (
                <Tooltip label="Clear the search">
                  <button
                    type="button"
                    className="icon-btn sm client-review-search-clear"
                    aria-label="Clear the search"
                    onClick={(e) => {
                      setQuery('');
                      (e.currentTarget.closest('label')?.querySelector('input') as HTMLInputElement | null)?.focus();
                    }}
                  >
                    <X aria-hidden />
                  </button>
                </Tooltip>
              )}
            </label>
          )}
          {pages.length === 0 ? (
            <p className="client-review-empty">The website has no pages to capture.</p>
          ) : listed.length === 0 ? (
            <p className="client-review-empty">
              No page matches “{query.trim()}”.{' '}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setQuery('');
                  focusSoon(() => mainRef.current?.querySelector<HTMLElement>('.client-review-search input'));
                }}
              >
                Show every page
              </button>
            </p>
          ) : (
            <>
              {/* Shown when focused: a way past a long list without a Tab for every page. */}
              {listed.length > 8 && (
                <button
                  type="button"
                  className="client-review-skip"
                  onClick={() => mainRef.current?.querySelector<HTMLElement>('.client-review-width')?.focus()}
                >
                  Skip to the round’s widths
                </button>
              )}
              <ul className="client-review-page-list" id={`${ids}-list`}>
                {listed.map((p) => (
                  <li key={choiceKey(p)}>
                    <label>
                      <input type="checkbox" checked={picked.includes(choiceKey(p))} onChange={(e) => toggle(p, e.target.checked)} />
                      <PageName page={p} />
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </fieldset>
        <section className="client-review-scope" aria-labelledby={`${ids}-scope`}>
          <h3 id={`${ids}-scope`}>This round</h3>
          <fieldset className="client-review-widths" disabled={locked}>
            <legend>Widths</legend>
            <div className="client-review-width-toggles">
              {PRESET_WIDTHS.map((w) => {
                const on = widthsOn.includes(w.width);
                return (
                  <button
                    type="button"
                    key={w.width}
                    className="btn btn-sm client-review-width"
                    aria-pressed={on}
                    onClick={() => setWidthsOn(on ? widthsOn.filter((x) => x !== w.width) : [...widthsOn, w.width])}
                  >
                    {w.label} <span className="client-review-px">{w.width}</span>
                  </button>
                );
              })}
              <label className="client-review-custom">
                <span className="sr-only">
                  Custom width in pixels, {MIN_REVIEW_WIDTH} to {MAX_REVIEW_WIDTH} (optional)
                </span>
                <input
                  className="input sm"
                  type="text"
                  inputMode="numeric"
                  value={customWidth}
                  placeholder="Custom"
                  aria-invalid={(!!typedWidth && !!shownWidthsError) || undefined}
                  aria-describedby={shownWidthsError ? `${ids}-widths` : `${ids}-range`}
                  onBlur={() => setTypingWidth(false)}
                  onChange={(e) => (setTypingWidth(true), setCustomWidth(e.target.value))}
                />
                <span className="client-review-px" id={`${ids}-range`}>
                  px
                </span>
              </label>
            </div>
            {shownWidthsError && (
              <p className="client-review-error" id={`${ids}-widths`} role="alert">
                <CircleAlert aria-hidden /> {shownWidthsError}
              </p>
            )}
          </fieldset>
          {pickedPages.length && roundWidths.length ? (
            <div className="client-review-section">
              <h4 aria-hidden>
                {busy === 'capture' ? `${plural(pictures, 'picture')} in this round` : `${plural(pictures, 'picture')} to take`}
              </h4>
              {!locked && pickedPages.length > 3 && (
                <button
                  type="button"
                  className="client-review-skip"
                  onClick={() => mainRef.current?.querySelector<HTMLElement>('.client-review-words input')?.focus()}
                >
                  Skip to the round’s name and note
                </button>
              )}
              <div className="client-review-table-wrap">
                <PicturesTable
                  caption={`Pictures in this round: ${plural(pictures, 'picture')} of ${plural(pickedPages.length, 'page')} at ${plural(roundWidths.length, 'width')}`}
                  pages={pickedPages}
                  widths={roundWidths}
                  cell={plannedCell}
                  remove={
                    locked
                      ? null
                      : (i) => (
                          <Tooltip label="Remove from this round">
                            <button
                              type="button"
                              className="icon-btn sm"
                              aria-label={`Remove ${pickedPages[i].title || pickedPages[i].route} (${pickedPages[i].route}) from this round`}
                              onClick={() => {
                                toggle(pickedPages[i], false);
                                // Focus stays in the table: the row that takes this one's place, or the one before; with
                                // the last page gone (and the table with it), the page list.
                                focusSoon(() => {
                                  const buttons = mainRef.current?.querySelectorAll<HTMLElement>('.client-review-table-remove button');
                                  return buttons?.length
                                    ? buttons[Math.min(i, buttons.length - 1)]
                                    : mainRef.current?.querySelector<HTMLElement>('.client-review-pages input');
                                });
                              }}
                            >
                              <X aria-hidden />
                            </button>
                          </Tooltip>
                        )
                  }
                />
              </div>
            </div>
          ) : (
            <p className="client-review-empty client-review-scope-empty">
              {pickedPages.length
                ? 'Choose a width to see the pictures this round makes.'
                : 'Choose pages on the left to see the pictures this round makes.'}
            </p>
          )}
          {pickedPages.some((p) => p.draft) && (
            <p className="client-review-aside">
              <Info aria-hidden /> A draft is shown in this review only. It stays out of the website until it is published.
            </p>
          )}
        </section>
      </div>
      {/* Under both columns: the round's words for the reviewer, or, while it captures, how far it has got. */}
      {busy === 'capture' ? (
        // While it captures, the round's name and note give way to how far it has got.
        <div className="client-review-progress-block">
          <strong>
            {tried
              ? tried.phase === 'saving'
                ? 'Keeping this round'
                : `Picture ${tried.done + 1} of ${tried.total}`
              : 'Building the pages'}
          </strong>
          <progress
            className="client-review-progress"
            aria-label="Capture progress"
            {...(tried ? { max: tried.total, value: tried.done } : {})}
          />
          <span className="client-review-progress-now" dir="auto">
            {stopping
              ? 'Stopping the capture…'
              : progress?.phase === 'capture'
                ? `${progress.title || progress.route} at ${progress.label}`
                : progress?.phase === 'saving'
                  ? progress.missed.length
                    ? `${progress.total - progress.missed.length} of ${plural(progress.total, 'picture')} taken; ${progress.missed.length} could not be.`
                    : `All ${plural(progress.total, 'picture')} taken.`
                  : 'Building the website for this review…'}
          </span>
          {round.trim() && (
            <span className="client-review-progress-now">
              For <span dir="auto">“{round.trim()}”</span>
            </span>
          )}
        </div>
      ) : (
        <fieldset className="client-review-words" disabled={locked}>
          <legend className="sr-only">For the reviewer</legend>
          <div className="client-review-words-start">
            <label className="field">
              <span className="field-label">Round name (optional)</span>
              <input
                className="input sm"
                type="text"
                value={round}
                maxLength={MAX_REVIEW_ROUND}
                placeholder={`Round ${(editions?.length ?? 0) + 1}`}
                onChange={(e) => setRound(e.target.value)}
              />
            </label>
            {/* What the client gets is said before it is captured, not only after (#5931). */}
            <p className="client-review-aside">
              <Info aria-hidden /> The file holds pictures, so its links, menus and forms don’t work. A live session shows them working.
            </p>
          </div>
          <label className="field">
            <span className="field-label">Note for the reviewer (optional)</span>
            <textarea
              className="textarea"
              rows={3}
              value={note}
              maxLength={MAX_REVIEW_NOTE}
              placeholder="What to look at in this round"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </fieldset>
      )}
    </div>
  );

  const detail = shown && (
    // Keyed by its round, so another round opens at its top (its name, reference and any warning), never partway down.
    <article key={shown.editionId} className="client-review-detail" aria-labelledby={`${ids}-round`}>
      <header className="client-review-detail-head">
        <h3 id={`${ids}-round`} dir="auto">
          {shown.round ?? madeAt(shown.createdAt)}
        </h3>
        <Facts className="client-review-meta">
          <span>
            Captured <time dateTime={shown.createdAt}>{madeAt(shown.createdAt).replace(/^Today/, 'today')}</time>
          </span>
          <span>
            Reference <code className="client-review-ref">{shown.editionId}</code>
          </span>
        </Facts>
      </header>
      {outcomeNote}
      {!outcomeHere?.missing?.length && reviewMissingPictures(shown).length > 0 && (
        <div className="scope-note instance client-review-outcome is-partial">
          <TriangleAlert />
          <div className="export-note-body">
            <strong>
              {plural(reviewMissingPictures(shown).length, 'picture')} could not be taken. The saved file says so in{' '}
              {reviewMissingPictures(shown).length === 1 ? 'its' : 'their'} place.
            </strong>
            <MissingPictures missing={reviewMissingPictures(shown)} />
          </div>
        </div>
      )}
      <section className="client-review-section" aria-labelledby={`${ids}-pictures`}>
        <h4 id={`${ids}-pictures`}>
          {shown.captures.every((c) => c.status === 'captured')
            ? `${plural(shown.captures.length, 'picture')} of ${plural(shown.routes.length, 'page')} at ${plural(shown.widths.length, 'width')}`
            : `${shown.captures.filter((c) => c.status === 'captured').length} of ${plural(shown.captures.length, 'picture')} taken, ${plural(shown.routes.length, 'page')} at ${plural(shown.widths.length, 'width')}`}
        </h4>
        <div className="client-review-table-wrap">
          <PicturesTable
            caption={`Pictures in ${shown.round ?? 'this round'}`}
            pages={shown.routes}
            widths={shown.widths}
            cell={(i, j) => {
              const c = shown.captures[i * shown.widths.length + j];
              return !c || c.status === 'captured'
                ? { kind: 'taken' }
                : {
                    kind: 'missing',
                    why: reviewMissingPictures({ routes: shown.routes, widths: shown.widths, captures: [c] })[0]?.detail ?? 'Not taken'
                  };
            }}
          />
        </div>
      </section>
      {shown.note && (
        <section className="client-review-section" aria-labelledby={`${ids}-note`}>
          <h4 id={`${ids}-note`}>Note for the reviewer</h4>
          <p className="client-review-note" dir="auto">
            {shown.note}
          </p>
        </section>
      )}
      <p className="client-review-aside">
        <Info aria-hidden /> Saved as one file, these pictures open in any browser without SiteOrigin Studio or the internet. Links, menus
        and forms need a live session.
      </p>
    </article>
  );

  const footer =
    view === NEW_ROUND ? (
      <>
        <span className="client-review-status" id={`${ids}-hint`}>
          {busy === 'capture' ? (
            <>
              <Spinner decorative />
              <span>{stopping ? 'Stopping the capture…' : 'Capturing this round. Escape or Stop capture ends it.'}</span>
            </>
          ) : busy === 'delete' ? (
            <>
              <Spinner decorative /> Deleting the round…
            </>
          ) : hint ? (
            <span className="client-review-hold">
              <Info aria-hidden />
              <span>
                {hint}
                {draftLink && linkedChoosable && !hold && !shownWidthsError && (
                  <>
                    {' '}
                    <button type="button" className="link-btn" onClick={addLinkedDraft}>
                      Choose it
                    </button>
                  </>
                )}
              </span>
            </span>
          ) : (
            // What Capture will take: its pages (and the drafts among them) at its widths.
            <span className="client-review-scope-line">
              {plural(pickedPages.length, 'page')} at {plural(roundWidths.length, 'width')}
              {pickedPages.some((p) => p.draft) && (
                <span className="badge">
                  {pickedPages.filter((p) => p.draft).length === 1
                    ? 'Includes a draft'
                    : `Includes ${pickedPages.filter((p) => p.draft).length} drafts`}
                </span>
              )}
            </span>
          )}
        </span>
        {busy === 'capture' ? (
          stoppable && (
            <button type="button" className="btn" aria-disabled={stopping || undefined} onClick={stop}>
              <CircleStop aria-hidden /> {stopping ? 'Stopping…' : 'Stop capture'}
            </button>
          )
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled={!!busy || cannot || !picked.length || undefined}
            aria-describedby={hint ? `${ids}-hint` : undefined}
            onClick={() => void capture()}
          >
            <Camera aria-hidden /> {pictures > 0 ? `Capture ${plural(pictures, 'picture')}` : 'Capture'}
          </button>
        )}
      </>
    ) : shown ? (
      <>
        <Tooltip state={readOnly ? 'This project is read-only.' : undefined}>
          <button
            type="button"
            className="btn btn-ghost client-review-delete"
            aria-disabled={!!busy || readOnly || undefined}
            aria-describedby={`${ids}-round`}
            onClick={() => void remove(shown)}
          >
            <Trash2 aria-hidden /> Delete round
          </button>
        </Tooltip>
        <span className="client-review-status">
          {busy === 'save' ? (
            <>
              <Spinner decorative /> Saving the review pages…
            </>
          ) : busy === 'delete' ? (
            <>
              <Spinner decorative /> Deleting the round…
            </>
          ) : null}
        </span>
        <button type="button" className="btn" aria-disabled={!!busy || undefined} onClick={() => void reuse(shown)}>
          <CopyPlus aria-hidden /> Use for a new round
        </button>
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={!!busy || undefined}
          aria-describedby={`${ids}-round`}
          onClick={(e) => void save(shown, e.currentTarget)}
        >
          Save as one file
        </button>
      </>
    ) : null;

  return (
    <Modal
      title="Client review"
      subtitle="Pictures of chosen pages, saved as one file a client opens without SiteOrigin Studio or the internet"
      icon={<FileImage />}
      wide
      busy={!!busy}
      onBusyEscape={busy === 'capture' ? stop : undefined}
      opener={opener}
      onClose={close}
      footer={footer}
    >
      <span className="sr-only" role="status">
        {announced}
      </span>
      <div className="client-review" aria-busy={!!busy || undefined}>
        <nav className="client-review-rail" aria-label="Review rounds" ref={railRef}>
          <button
            type="button"
            className="client-review-rail-item client-review-new"
            aria-current={view === NEW_ROUND || undefined}
            aria-disabled={!!busy || undefined}
            data-autofocus
            onClick={() => !busy && setView(NEW_ROUND)}
          >
            <Plus aria-hidden /> New round
            {preparing && view !== NEW_ROUND && <span className="client-review-new-note">{plural(picked.length, 'page')} chosen</span>}
          </button>
          <h3 className="client-review-rail-title">
            Captured rounds{editions && editions.length > 0 && <span className="client-review-rail-count">{editions.length}</span>}
          </h3>
          {loadFailed && (
            <div className="client-review-load-failed" role="alert">
              <p className="client-review-empty">
                <CircleAlert aria-hidden /> The captured rounds could not be read.
              </p>
              <button
                type="button"
                className="btn btn-sm"
                aria-disabled={!!busy || undefined}
                onClick={() =>
                  !busy &&
                  void load().then(
                    (list) =>
                      list &&
                      focusSoon(
                        () =>
                          railRef.current?.querySelector<HTMLElement>('[data-round]') ??
                          railRef.current?.querySelector('.client-review-new')
                      )
                  )
                }
              >
                Try again
              </button>
            </div>
          )}
          {editions === null ? (
            <p className="client-review-empty">Loading…</p>
          ) : editions.length === 0 ? (
            !loadFailed && <p className="client-review-empty">Each round you capture is kept here, to save again or build on later.</p>
          ) : (
            <ul>
              {editions.map((m) => {
                const drafts = m.routes.filter((p) => p.draft).length;
                const missing = reviewMissingPictures(m).length;
                return (
                  <li key={m.editionId}>
                    <button
                      type="button"
                      className="client-review-rail-item"
                      data-round={m.editionId}
                      aria-current={view === m.editionId || undefined}
                      aria-disabled={!!busy || undefined}
                      onClick={() => !busy && (setView(m.editionId), outcome?.editionId !== m.editionId && setOutcome(null))}
                    >
                      <strong dir="auto">{m.round ?? madeAt(m.createdAt)}</strong>
                      <span className="sr-only">, </span>
                      {m.round && <time dateTime={m.createdAt}>{madeAt(m.createdAt)}</time>}
                      {m.round && <span className="sr-only">, </span>}
                      <span className="client-review-rail-holds">
                        {plural(m.routes.length, 'page')}
                        {drafts > 0 && (
                          <>
                            <span className="sr-only">, </span>
                            <span className="badge">{drafts === 1 ? '1 draft' : `${drafts} drafts`}</span>
                          </>
                        )}
                      </span>
                      <span className="sr-only">, </span>
                      <span className="client-review-rail-holds">{inWords(m.widths.map(widthName))}</span>
                      {/* What is missing is said before the note (it shows last, under it, so names line up). */}
                      {missing > 0 && (
                        <>
                          <span className="sr-only">, </span>
                          <span className="badge amber client-review-rail-missing">
                            <TriangleAlert aria-hidden /> {missing === 1 ? '1 picture not taken' : `${missing} pictures not taken`}
                          </span>
                        </>
                      )}
                      {/* Two rounds of the same pages tell apart by what the reviewer was asked: its start, on one line. */}
                      {m.note && (
                        <>
                          <span className="sr-only">, note: </span>
                          <span className="client-review-rail-note" dir="auto">
                            {m.note.length > 80 ? `${m.note.slice(0, 80).trimEnd()}…` : m.note}
                          </span>
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>
        <div className="client-review-main" ref={mainRef}>
          {view === NEW_ROUND ? composer : detail}
        </div>
      </div>
    </Modal>
  );
}
