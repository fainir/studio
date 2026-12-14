import { useRef, useEffect, useState, type ReactNode } from 'react';
import { Link as LinkIcon, CheckCheck, Languages, ChevronRight, MoreHorizontal, ArrowRight } from 'lucide-react';
import type { PageDoc, ProjectState } from '@shared/types';
import { isDraftPage } from '@engine/published-state';
import { applyOps, getState, setState, useStore, type ComparisonList } from '../../store';
import { isRemoteShell } from '../../lib/remote-session';
import { useMenu, type MenuItem, Field, DraftInput } from '../../components/ui';
import { Tooltip } from '../../components/Tooltip';
import { selectPage } from '../../lib/actions';
import {
  siteLanguage,
  translationPeers,
  linkedGroup,
  lookAlikePages,
  linkClash,
  languageKey,
  pageLanguage,
  isLanguageCode,
  pageDirection
} from '@shared/languages';
import { nextToReview, reviewRecords, translationReview, translationsToReview, versionsWaitingOn } from '@shared/translation-review';
import { openEditorDestination } from '../../lib/open-destination';
import { languageCodeFor } from '../site-details';
import { LanguageSuggestions } from '../LanguageSuggestions';
import { pageAlive } from '../../lib/page-settings';
import { LEVEL, Section } from './chrome';
import { focusName } from './reveal';
import { listOf } from '../../lib/list-of';

/** The language a page is written in, and the same page in other languages. */
export function PageLanguage({ page, state }: { page: PageDoc; state: ProjectState }) {
  const site = siteLanguage(state.site);
  const peers = translationPeers(state, page);
  const group = linkedGroup(state, page);
  const own = typeof page.language === 'string' ? page.language : '';
  const menu = useMenu();
  // Setting a page's language and linking its translations are the host's (shared/live/capabilities.ts).
  const guest = useStore(isRemoteShell);
  const linkButton = useRef<HTMLButtonElement>(null);
  // Set by Unlink (true) or by linking a page (its ID): once the rows have changed, focus moves on to the button for
  // linking another version, or, when that has gone with the last page it could link, to the page just linked.
  const refocus = useRef<string | boolean>(false);
  useEffect(() => {
    const to = refocus.current;
    if (!to) return;
    refocus.current = false;
    // With nothing left to link (the line said why in its place), the section's own field takes focus.
    const panel = '#dock-panel-inspect';
    (
      linkButton.current ??
      (typeof to === 'string' ? document.querySelector<HTMLElement>(`${panel} [data-translation="${CSS.escape(to)}"]`) : null) ??
      document.querySelector<HTMLElement>(`${panel} [aria-label="Page language"]`)
    )?.focus();
  }, [peers.length]);
  // Two sets of translations are never merged: a page with translations joins only pages without any of their own.
  // A page that can't join is offered refused, with the reason under it: it is in another set, or a language this
  // set already has would be there twice.
  const mine = new Set([page.id, ...peers.map((p) => p.id)]);
  const candidates = state.site.pageOrder
    .map((id) => state.pages[id])
    .filter((p) => p && !mine.has(p.id))
    .map((p) =>
      group && linkedGroup(state, p)
        ? { page: p, reason: 'In another set of translations', direct: null }
        : { page: p, ...clashReason(state, page, p, mine) }
    );
  // A link the project refuses changes no rows: nothing to move focus on from.
  const link = (pageId: string, to: string | null, label: string) =>
    void applyOps([{ type: 'page.update', pageId, linkTranslationTo: to }], label).then((r) => !r && (refocus.current = false));
  // Closed until wanted: its heading says what the page is written in and how many versions it has.
  const name = languageName(own || site);
  // With translations, a long language name gives way before their count does: the count says what opening it shows.
  const summary = peers.length ? (
    <span className="scope-split">
      <span className="scope-lead">{name} </span>
      <span className="scope-tail">
        with {peers.length} translation{peers.length === 1 ? '' : 's'}
      </span>
    </span>
  ) : own ? (
    name
  ) : (
    // Following the site: a long name gives way before the words that say so.
    <span className="scope-split">
      <span className="scope-lead">{name} </span>
      <span className="scope-tail">(site language)</span>
    </span>
  );
  // When nothing can be linked only because every other page is in a language this set has (a site in one language,
  // the usual case), one line says so in place of the button: a menu of refusals would say it once a row.
  const open = candidates.filter((c) => !c.reason);
  const refused = candidates.filter((c) => c.reason);
  const twins = new Set(refused.map((c) => c.direct));
  const n = refused.length;
  const others = n === 1 ? 'The other page is' : n === 2 ? 'Both other pages are' : `All ${n} other pages are`;
  const give = peers.length ? 'Give one a language none of these versions has yet' : 'Give one another language';
  const sameAll =
    open.length || !n || twins.has(null)
      ? null
      : twins.size === 1
        ? `${others} in ${languageName([...twins][0]!)} too. ${give}, then link it here.`
        : `${others} in a language one of these versions already has. ${give}, then link it here.`;
  // A page with versions of its own brings them along: said on its row, before it is chosen.
  const joins = (p: PageDoc) => {
    const theirs = translationPeers(state, p).map((t) => pageLanguageName(state, t));
    return theirs.length ? `, with its ${listOf(theirs)} version${theirs.length === 1 ? '' : 's'}` : '';
  };
  // Two rows that read alike (same title, same language) each add the page's address, so the one meant can be told.
  const alike = lookAlikePages(
    state,
    candidates.map((c) => c.page)
  );
  const at = (p: PageDoc) => (alike.has(p.id) ? ` at ${p.route}` : '');
  // The pages that can be linked first, each with its language; then those that can't, each saying why.
  const items = (): MenuItem[] => {
    return [
      ...(open.length ? [] : [{ info: true, label: 'No page can be linked yet. Each one says why.' }]),
      ...open.map(({ page: p }) => ({
        id: p.id,
        label: p.title,
        description: `${isDraftPage(state, p) ? `Draft in ${pageLanguageName(state, p)}` : pageLanguageName(state, p)}${at(p)}${joins(p)}`,
        onSelect: () => ((refocus.current = p.id), link(page.id, p.id, 'Link translation'))
      })),
      ...(open.length && refused.length ? [{ heading: 'Can’t be linked' }] : []),
      ...refused.map(({ page: p, reason }) => ({
        id: p.id,
        label: p.title,
        // The address leads, so it is read as the candidate's own, never as this page's.
        description: alike.has(p.id) ? `At ${p.route}. ${reason!}` : reason!,
        disabled: true
      }))
    ];
  };
  return (
    <Section title="Language" id="page-language" level={LEVEL} defaultOpen={false} scope={summary}>
      <PageLanguageField page={page} state={state} />
      {/* One line under the field: why there is no Link button when there isn't one, else what linking does. */}
      <Field
        label={peers.length ? 'Versions' : 'Translations'}
        hint={
          !candidates.length
            ? peers.length
              ? 'Every other page is already linked'
              : 'No other pages yet'
            : sameAll
              ? peers.length
                ? 'No more translations to link'
                : 'No page in another language yet'
              : undefined
        }
        info={`The same page in another language, so search engines show each visitor theirs. ${!candidates.length && !peers.length ? 'Add a translation to copy this page into another language, linked here.' : (sameAll ?? 'To let visitors switch, link to the other version from the page.')}`}
      >
        {peers.length > 0 && (
          // Every version, this page among them, in page order: the same set, in the same order, on each of its pages.
          <ul className="insp-translations" aria-label="Versions of this page">
            {[page, ...peers]
              .sort((a, b) => state.site.pageOrder.indexOf(a.id) - state.site.pageOrder.indexOf(b.id))
              .map((p) => (
                <VersionRow
                  key={p.id}
                  state={state}
                  page={p}
                  current={page}
                  onOpen={() => openVersion(state, page, p, 'versions')}
                  aside={
                    p.id === page.id ? null : (
                      <Tooltip label="Options" side="left">
                        <button
                          className="icon-btn sm insp-version-more"
                          aria-label={`${p.title} version options`}
                          {...menu.triggerProps(p.id)}
                          onClick={(e) =>
                            menu.openAt(
                              e.currentTarget,
                              [
                                {
                                  label: 'Unlink translation',
                                  description: `Keeps ${p.title}. It is no longer a version of this page.`,
                                  onSelect: () => {
                                    refocus.current = true;
                                    link(p.id, null, 'Unlink translation');
                                  }
                                }
                              ],
                              `${p.title} version options`
                            )
                          }
                        >
                          <MoreHorizontal aria-hidden="true" />
                        </button>
                      </Tooltip>
                    )
                  }
                />
              ))}
          </ul>
        )}
        {(!guest || (candidates.length > 0 && !sameAll)) && (
          <div className="insp-translation-actions">
            {/* A copy of this page in another language, linked here, in one step (#4164). */}
            {!guest && (
              <button
                className="btn btn-sm"
                data-add-translation
                onClick={() => setState({ modal: { kind: 'add-translation', pageId: page.id } })}
              >
                <Languages aria-hidden="true" /> Add translation
              </button>
            )}
            {candidates.length > 0 && !sameAll ? (
              <button
                ref={linkButton}
                className="btn btn-sm"
                data-link-translation
                {...menu.triggerProps()}
                onClick={(e) => menu.openAt(e.currentTarget, items, 'Link a translation')}
              >
                <LinkIcon aria-hidden="true" /> Link a translation
              </button>
            ) : null}
          </div>
        )}
        {menu.node}
      </Field>
    </Section>
  );
}

/**
 * Why `other` can't join `page`'s translations, or no reason: a language would be there twice. Named from where the author
 * stands: "English, like this page", or, when the clash is with a page `other` is already linked to, "Its English
 * version, Home, would clash with About".
 */
function clashReason(
  state: ProjectState,
  page: PageDoc,
  other: PageDoc,
  mine: Set<string>
): { reason: string | null; direct: string | null } {
  const clash = linkClash(state, page, other);
  if (!clash) return { reason: null, direct: null };
  const lang = languageName(clash.language);
  const ours = mine.has(clash.a.id) ? clash.a : clash.b;
  const theirs = ours === clash.a ? clash.b : clash.a;
  const here = ours.id === page.id ? 'this page' : ours.title;
  // `direct`: the page itself is in a language this set has, the one refusal a single line can speak for.
  if (theirs.id === other.id) return { reason: `${lang}, like ${here}`, direct: languageKey(clash.language) };
  if (!mine.has(theirs.id)) return { reason: `Its ${lang} version, ${theirs.title}, would clash with ${here}`, direct: null };
  return { reason: `${lang} twice already: ${clash.a.title} and ${clash.b.title}`, direct: null };
}

/**
 * Translation review (#2127, #5927), on both sides of a change. On a page behind another version: the versions that
 * changed since it was last brought up to date, each opening to compare, and Mark up to date once it has been checked.
 * On the version that changed: the versions still to be checked against it, each opening its own review. Once a page is
 * marked up to date it says so and offers the next page waiting for review. Shown only while there is something to say,
 * and in Content mode too, where the Language section is not: keeping words in step is content work.
 */
export function TranslationReview({ page, state }: { page: PageDoc; state: ProjectState }) {
  const revision = useStore((s) => s.snapshot?.revision);
  // The page just marked up to date, so this section stays to say so and offer the next review.
  const [marked, setMarked] = useState<string | null>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const doneNote = useRef<HTMLParagraphElement>(null);
  const waitingList = useRef<HTMLUListElement>(null);
  const entries = translationReview(state, page);
  const waiting = versionsWaitingOn(state, page);
  // Marked up to date: said so even when versions are still to be checked against what this page now says (its own
  // edits made while it was reviewed), which are then the next thing to do.
  const done = marked === page.id && !entries.length;
  const next = done && !waiting.length ? nextToReview(state, page) : null;
  useEffect(() => {
    if (!done) return;
    // Focus goes on to what comes next, so it never drops out of the section with the button that was pressed.
    (nextButton.current ?? waitingList.current?.querySelector<HTMLElement>('button') ?? doneNote.current)?.focus();
  }, [done]);
  if (!entries.length && !waiting.length && !done) return null;
  const pending = entries.filter((e) => e.state === 'pending').map((e) => e.page);
  const scope = pending.length ? (
    <span className="badge amber insp-review-scope">Needs review</span>
  ) : entries.length ? (
    'Edited here since'
  ) : waiting.length ? (
    `${waiting.length} to check`
  ) : (
    'Up to date'
  );
  return (
    <Section title="Translation review" id="page-translation-review" level={LEVEL} scope={scope}>
      {entries.length > 0 && (
        <>
          <p className="muted insp-note">
            {pending.length ? (
              <>
                <NamedList state={state} pages={pending} /> changed since this page was last updated. Compare them, then mark this page up
                to date.
              </>
            ) : (
              <>
                This page has been edited since <NamedList state={state} pages={entries.map((e) => e.page)} /> changed. Mark it up to date
                once it says the same.
              </>
            )}
          </p>
          <ul className="insp-translations" aria-label="Versions changed since this page was updated">
            {entries.map(({ page: p }) => (
              <VersionRow
                key={p.id}
                state={state}
                page={p}
                current={page}
                onOpen={() => openVersion(state, page, p, 'changed')}
                aside={<span className="insp-version-slot" aria-hidden="true" />}
                dataReview={p.id}
              />
            ))}
          </ul>
          <button
            id="page-translation-up-to-date"
            className="btn btn-sm insp-inline-btn"
            onClick={() =>
              void applyOps(
                [{ type: 'page.update', pageId: page.id, translationUpToDate: true }],
                `Mark ${page.title} up to date`,
                undefined,
                revision
              ).then((r) => {
                if (!r) return;
                setMarked(page.id);
                // A comparison opened from this review is over; one opened from another page's review goes on.
                if (getState().translationCompare?.from === page.id) setState({ translationCompare: null });
              })
            }
          >
            <CheckCheck aria-hidden="true" /> Mark up to date
          </button>
        </>
      )}
      {done && (
        <div className="insp-review-done" role="status">
          <p className="insp-note" ref={doneNote} tabIndex={-1}>
            <strong lang={pageLanguage(state.site, page)} dir={pageDirection(state.site, page)}>
              {page.title}
            </strong>{' '}
            is up to date.
            {waiting.length ? '' : next ? ' Next waiting for review:' : ' No other page is waiting for review.'}
          </p>
          {next && (
            <button
              ref={nextButton}
              className="btn btn-sm insp-inline-btn insp-next-review"
              data-next-review={next.id}
              onClick={() => openReview(next)}
            >
              <ArrowRight aria-hidden="true" />
              <span className="ellipsis" lang={pageLanguage(state.site, next)} dir={pageDirection(state.site, next)}>
                {next.title}
              </span>
              <span className="insp-next-language">({pageLanguageName(state, next)})</span>
            </button>
          )}
        </div>
      )}
      {waiting.length > 0 && (
        <>
          <p className="muted insp-note">
            {waiting.length === 1 ? 'This version hasn’t' : 'These versions haven’t'} been checked since this page changed.
          </p>
          <ul className="insp-translations" aria-label="Versions waiting to be checked against this page" ref={waitingList}>
            {waiting.map((p) => (
              <VersionRow
                key={p.id}
                state={state}
                page={p}
                current={page}
                onOpen={() => openVersion(state, page, p, 'waiting')}
                aside={<span className="insp-version-slot" aria-hidden="true" />}
                dataWaiting={p.id}
              />
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

/**
 * One version of a page, as Translation review and Language both list it (#5927): its title in its own language, then
 * its language, Draft, and where it stands with the page open. Opens that version; the page open is marked, not a link.
 */
function VersionRow({
  state,
  page: p,
  current,
  onOpen,
  aside,
  dataReview,
  dataWaiting
}: {
  state: ProjectState;
  page: PageDoc;
  current: PageDoc;
  onOpen: () => void;
  aside?: ReactNode;
  dataReview?: string;
  dataWaiting?: string;
}) {
  const self = p.id === current.id;
  const lang = pageLanguageName(state, p);
  const draft = isDraftPage(state, p);
  // Where it stands, each badge about the version on its row: it changed since the page open was last updated ("Changed",
  // amber, while that page has not been touched since; "Changed earlier", neutral, once it has been edited), it is
  // itself behind a version (the "Needs review" Pages shows on it), or it has been edited since one changed and is not
  // yet marked up to date.
  const mine = self ? undefined : reviewRecords(current)[p.id];
  const behind = translationsToReview(state, p);
  const edited = !behind.length && translationReview(state, p).length > 0;
  const badges: { text: string; amber: boolean; tip: string }[] = [];
  if (mine === 'pending') badges.push({ text: 'Changed', amber: true, tip: 'Changed since this page was last updated' });
  if (mine === 'updated') badges.push({ text: 'Changed earlier', amber: false, tip: 'Changed before this page’s latest edits' });
  if (behind.length) badges.push({ text: 'Needs review', amber: true, tip: `Behind ${listOf(behind.map((b) => named(state, b)))}` });
  if (edited) badges.push({ text: 'Edited since', amber: false, tip: 'Edited since another version changed, not yet marked up to date' });
  // What opening it does, by the same rule as openVersion.
  const opens = mine ? 'Opens to compare with this page' : behind.length || edited ? 'Opens its translation review' : '';
  const said = [...badges.map((b) => b.tip), opens].filter(Boolean).join('. ');
  // Read as a list ("Kontakt, German, needs review"), so each fact after the title is set off by a comma.
  const comma = <span className="sr-only">, </span>;
  const body = (
    <>
      <span className="insp-translation-title" lang={pageLanguage(state.site, p)} dir={pageDirection(state.site, p)}>
        {p.title}
      </span>
      <span className="insp-translation-meta">
        {comma}
        {lang}
        {self && (
          <>
            {comma}
            <span className="badge insp-version-self">This page</span>
          </>
        )}
        {draft && (
          <>
            {comma}
            <span className="badge">Draft</span>
          </>
        )}
        {badges.map((b) => (
          <span key={b.text} className="insp-translation-state">
            {comma}
            <span className={b.amber ? 'badge amber' : 'badge'}>{b.text}</span>
          </span>
        ))}
      </span>
    </>
  );
  return (
    <li className={self ? 'insp-version current' : 'insp-version'}>
      {self ? (
        <div className="insp-translation">{body}</div>
      ) : (
        // What its badges mean and what opening it does, said on the button itself, so focus reaches them (#5927).
        <Tooltip side="left" state={said} silent={!said}>
          <button
            className="insp-translation"
            data-translation={dataReview || dataWaiting ? undefined : p.id}
            data-translation-review={dataReview}
            data-review-state={dataReview ? mine : undefined}
            data-waiting-review={dataWaiting}
            onClick={onOpen}
          >
            {body}
            <ChevronRight className="insp-version-go" aria-hidden="true" />
          </button>
        </Tooltip>
      )}
      {aside}
    </li>
  );
}

/**
 * Opens another version from either list, by what its row says (#5927): one that changed since this page was updated
 * opens to compare, offering the way back to this review; one with a review of its own (behind a version, or edited
 * since one changed) opens at that review; any other opens plainly.
 */
function openVersion(state: ProjectState, current: PageDoc, p: PageDoc, list: ComparisonList) {
  if (reviewRecords(current)[p.id]) {
    selectPage(p.id, null);
    setState({ translationCompare: { from: current.id, source: p.id, list, arriving: true } });
    return;
  }
  if (translationReview(state, p).length) return openReview(p);
  selectPage(p.id, null);
  focusName();
}

const openReview = (p: PageDoc) => openEditorDestination({ kind: 'pageSeo', pageId: p.id, field: 'translationReview' });

/** A page by title and language by name: "Kontakt (German)". */
const named = (state: ProjectState, p: PageDoc) => `${p.title} (${pageLanguageName(state, p)})`;

/** Pages by title, each in its own language, and language by name, as a sentence lists them (#5927). */
function NamedList({ state, pages }: { state: ProjectState; pages: PageDoc[] }) {
  // The separators listOf would use, found by listing placeholders, so the titles keep their own language.
  const marks = pages.map((_, i) => `\u0000${i}\u0000`);
  const parts = listOf(marks).split(/\u0000(\d+)\u0000/);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return part;
        const p = pages[Number(part)];
        return (
          <span key={p.id}>
            <span lang={pageLanguage(state.site, p)} dir={pageDirection(state.site, p)}>
              {p.title}
            </span>{' '}
            ({pageLanguageName(state, p)})
          </span>
        );
      })}
    </>
  );
}

/** A page's language by name ("French"), its own or the site's. */
const pageLanguageName = (state: ProjectState, p: PageDoc) => languageName(pageLanguage(state.site, p));

/** The longest language code a page can save, as the site's. */
const PAGE_LANGUAGE_MAX = 20;

/**
 * The page's own language, typed as a language's name ("French") or a code ("fr-CA") and saved as the code, as the
 * site's Language field takes it. Empty uses the site language, named in the hint.
 */
function PageLanguageField({ page, state }: { page: PageDoc; state: ProjectState }) {
  const site = siteLanguage(state.site);
  const peers = translationPeers(state, page);
  const own = typeof page.language === 'string' ? page.language : '';
  const [error, setError] = useState<string | null>(null);
  const shown = languageName(own || site);
  // Clearing the field would give this page the site language, which another version may already have.
  const siteTwin = own ? peers.find((p) => languageKey(pageLanguage(state.site, p)) === languageKey(site)) : undefined;
  return (
    <Field
      label="Page language"
      error={error}
      hint={
        own ? (
          <>
            <strong className="insp-lang-name">{shown}</strong> for this page.{' '}
            {siteTwin ? `${siteTwin.title} is the ${languageName(site)} version.` : 'Clear the field to use the site language.'}
          </>
        ) : peers.length ? (
          <>
            <strong className="insp-lang-name">{shown}</strong>, the site language.
          </>
        ) : undefined
      }
    >
      <DraftInput
        value={own}
        placeholder={languageName(site)}
        list={`${page.id}-language-suggestions`}
        keep={`page:${page.id}:language`}
        keepWhile={pageAlive(page.id)}
        check={(v) => {
          const code = languageCodeFor(v) ?? v.trim();
          if (code && !isLanguageCode(code)) return { message: 'Type a language, such as French, or a code, such as fr-CA.' };
          if (code.length > PAGE_LANGUAGE_MAX) return { message: `A language code can be at most ${PAGE_LANGUAGE_MAX} characters.` };
          // A language one of its translations already has (or, cleared, the site's) would be there twice.
          const twin = peers.find((p) => languageKey(pageLanguage(state.site, p)) === languageKey(code || site));
          return twin
            ? {
                message: `${twin.title} is already the ${languageName(code || site)} version. Give it another language first, or unlink it.`
              }
            : null;
        }}
        onProblem={(p) => setError(p?.message ?? null)}
        onCommit={(v) =>
          void applyOps(
            [{ type: 'page.update', pageId: page.id, language: languageCodeFor(v) ?? v.trim() }],
            `Change page language (${page.title})`
          )
        }
        ariaLabel="Page language"
      />
      <LanguageSuggestions id={`${page.id}-language-suggestions`} />
    </Field>
  );
}

/** A language code by name ("fr" → "French"), or the code itself when it isn't one the system knows. */
function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}
