/**
 * The WordPress migration scorecard (#5783), in Project health while the project has a WordPress import's record its
 * author has not dismissed: how many of the addresses the import found are served at the same address, sent on by a
 * redirect, or lost, as the website would be published now (generator/migration-parity), and each one with where it
 * leads or why it leads nowhere; then how the search settings it brought stand (./MigrationCoverage). Dismissing it puts
 * it away, nothing else, with an Undo in the dialog's footer; a later import brings it back. Read-only, it is read and
 * not dismissed; a live session's guest never has it.
 */
import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, CircleCheck, TriangleAlert } from 'lucide-react';
import type { ProjectState } from '@shared/types';
import type { MigrationUrlKind } from '@shared/wordpress-migration';
import { isExternalRedirect } from '@shared/redirects';
import { holdingMode } from '@shared/site-visibility';
import { migrationParity, type ExpectedItem, type MigrationParity, type ParityOutcome, type ParityRow } from '@generator/migration-parity';
import { api, commitOps, getState, trackHistory, useStore } from '../../store';
import { viewRole } from '../../lib/remote-session';
import { openSiteSettings, siteSettingsGroups } from '../../lib/site-settings';
import { useScheduleTick } from '../../lib/schedule-tick';
import { Segmented } from '../../components/ui';
import type { MigrationSeo } from '../../lib/migration-seo';
import { MigrationCoverage } from './MigrationCoverage';
import { HealthRow, ShowMore, useRowBatches } from './parts';

/** The scorecard of `state`, worked out once for it and for which scheduled entries are on the website, or null with none to show. */
export function useMigrationParity(state: ProjectState | null): MigrationParity | null {
  const host = useStore((s) => !viewRole(s));
  const clock = useScheduleTick();
  return useMemo(() => (state && host ? migrationParity(state) : null), [state, host, clock]);
}

const OUTCOME_NAMES: Record<ParityOutcome, string> = { unmapped: 'Unmapped', redirected: 'Redirected', matched: 'Matched 1:1' };
const KIND_NAMES: Record<MigrationUrlKind, string> = {
  post: 'Post',
  page: 'Page',
  category: 'Category',
  tag: 'Tag',
  term: 'Term',
  author: 'Author',
  feed: 'Feed'
};

/**
 * Put the scorecard away. Its Undo takes back that one History step, as an unused style's removal does: “Undoing…”
 * while it runs, then what came of it.
 */
async function dismiss(said: (text: string, undo?: () => void) => void) {
  const r = await commitOps([{ type: 'wordpressMigration.manage', action: 'dismiss' }], 'Dismiss WordPress migration scorecard');
  if (!r?.ok) return;
  const { entryId, workspaceKey } = r;
  if (!workspaceKey || getState().snapshot?.workspaceKey !== workspaceKey) return;
  const undo = entryId
    ? async () => {
        said('Undoing…');
        const res = await trackHistory(() => api.project.undoEntry(entryId, workspaceKey)).catch(() => null);
        if (getState().snapshot?.workspaceKey !== workspaceKey) return;
        said(res?.ok ? 'The WordPress migration scorecard is back.' : (res?.error?.message ?? 'That change could not be undone.'));
      }
    : undefined;
  said('WordPress migration scorecard dismissed. Your content and redirects are unchanged.', undo && (() => void undo()));
}

export function WordpressMigration({
  parity,
  seo,
  seoUpdating,
  readOnly,
  focusOnOpen,
  said
}: {
  parity: MigrationParity;
  /** How the search settings it brought stand: null with none to show, undefined until they are worked out. */
  seo: MigrationSeo | null | undefined;
  seoUpdating: boolean;
  readOnly: boolean;
  focusOnOpen: boolean;
  /** What dismissing it did, with its Undo, said in the dialog's footer. */
  said: (text: string, undo?: () => void) => void;
}) {
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const batches = useRowBatches();
  const [busy, setBusy] = useState(false);
  // The list chosen; until one is, the first with an address in it, what to put right before the rest.
  const [chosen, setChosen] = useState<ParityOutcome | null>(null);
  // Where Redirects is offered: not with the design locked (Content mode).
  const redirects = useStore((s) => siteSettingsGroups(s).includes('redirects'));
  // Likewise Site details, where the Public URL a feed waits for is set.
  const details = useStore((s) => siteSettingsGroups(s).includes('details'));
  const held = useStore((s) => !!s.snapshot && !!holdingMode(s.snapshot.state.site));
  const when = held ? 'once it is public' : 'as you would publish it now';
  const { counts, rows } = parity;
  const total = rows.length;
  const shown = chosen ?? (counts.unmapped ? 'unmapped' : counts.redirected ? 'redirected' : 'matched');
  const list = useMemo(() => rows.filter((r) => r.outcome === shown), [rows, shown]);
  const limit = batches.limit(shown);
  return (
    <section
      ref={section}
      className={`health-group wordpress-migration ${counts.unmapped || parity.unverified || parity.replaced || seo?.counts.attention ? 'warn' : 'quiet'}`}
      aria-labelledby={`${id}-head`}
      data-group="wordpress-migration"
    >
      <div className="health-group-head">
        <h3 id={`${id}-head`} tabIndex={-1} data-autofocus={focusOnOpen || undefined}>
          WordPress migration
        </h3>
        {!readOnly && (
          <button
            className="btn btn-sm"
            aria-label="Dismiss the WordPress migration scorecard"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) return;
              setBusy(true);
              void dismiss(said).finally(() => setBusy(false));
            }}
          >
            Dismiss
          </button>
        )}
      </div>
      <h4 id={`${id}-urls`}>{parity.imports === 1 ? 'URLs found in this import' : `URLs found in these ${parity.imports} imports`}</h4>
      {parity.unverified > 0 && (
        // Items whose old URL was never known (#6154): none of the counts below can say it works.
        <p className="health-note" data-testid="migration-unverified">
          {`${parity.unverified.toLocaleString('en')} imported ${parity.unverified === 1 ? 'item’s old URL is' : 'items’ old URLs are'} unverified and not counted here: the database didn’t say where the old site put ${parity.unverified === 1 ? 'its post type' : 'their post types'}. Once you know ${parity.unverified === 1 ? 'it' : 'them'}, add a redirect in Redirects to keep ${parity.unverified === 1 ? 'it' : 'them'} working.`}
        </p>
      )}
      {total === 0 ? (
        <p className="health-note">The import named none of the old site’s URLs.</p>
      ) : (
        <>
          <p className="health-note">
            {counts.unmapped
              ? `${(total - counts.unmapped).toLocaleString('en')} of ${total.toLocaleString('en')} ${total === 1 ? 'URL works' : 'URLs work'} on the website ${when}. Visitors to an unmapped one would not find what was there.`
              : `${total === 1 ? 'The URL works' : `All ${total.toLocaleString('en')} URLs work`} on the website ${when}.`}
          </p>
          {parity.replaced > 0 && (
            // Working, but not with what was imported for them (#6100): fine when meant, so said, not counted as lost.
            <p className="health-note" data-testid="migration-replaced">
              {`${total === 1 ? 'It opens' : parity.replaced === 1 ? 'One of them opens' : `${parity.replaced.toLocaleString('en')} of them open`} something other than the page or post imported for ${parity.replaced === 1 ? 'it' : 'each'}. That is fine if you meant to replace what was there; otherwise, each says where its original is now.`}
            </p>
          )}
          <div className="migration-bar">
            <Segmented<ParityOutcome>
              radio
              labelledBy={`${id}-urls`}
              value={shown}
              onChange={setChosen}
              options={(['unmapped', 'redirected', 'matched'] as const).map((o) => ({
                value: o,
                label: (
                  <>
                    {OUTCOME_NAMES[o]} <span className="migration-count">{counts[o].toLocaleString('en')}</span>
                  </>
                )
              }))}
            />
            {redirects && (
              <button
                className="btn btn-sm"
                // Read-only, Redirects offers nothing to add: its tester takes focus.
                onClick={() =>
                  openSiteSettings(null, {
                    section: 'site-redirects',
                    control: ['#site-redirects-add:not(:disabled)', '#site-redirects-test']
                  })
                }
              >
                Go to Redirects
              </button>
            )}
          </div>
          {list.length === 0 ? (
            <p className="health-note">{EMPTY[shown]}</p>
          ) : (
            <ul className="health-list" aria-label={OUTCOME_NAMES[shown]}>
              {list.slice(0, limit).map((r) => (
                <UrlRow key={r.from} row={r} details={details} readOnly={readOnly} />
              ))}
              {list.length > limit && (
                <ShowMore
                  label="Show more URLs"
                  shown={limit}
                  total={list.length}
                  onMore={() => batches.more(shown, () => section.current?.querySelectorAll<HTMLElement>('.health-row')[limit])}
                />
              )}
            </ul>
          )}
        </>
      )}
      {seo !== null && <MigrationCoverage coverage={seo ?? null} updating={seoUpdating} />}
    </section>
  );
}

const EMPTY: Record<ParityOutcome, string> = {
  unmapped: 'No URL is unmapped.',
  redirected: 'No URL is redirected.',
  matched: 'No URL is at the same address.'
};

/** One address: what it was, with where it leads, or why it leads nowhere. */
function UrlRow({ row: r, details, readOnly }: { row: ParityRow; details: boolean; readOnly: boolean }) {
  return (
    <HealthRow
      tone={r.outcome === 'unmapped' || r.expected ? 'warn' : 'quiet'}
      icon={
        r.outcome === 'unmapped' ? (
          <TriangleAlert />
        ) : r.outcome === 'redirected' ? (
          <ArrowRight className="migration-go" />
        ) : (
          <CircleCheck />
        )
      }
      item={`migration-url:${r.from}`}
      actions={
        r.reason === 'feed-url' &&
        details && (
          <button className="btn btn-sm" onClick={() => openSiteSettings('baseUrl')}>
            {readOnly ? 'Go to Public URL' : 'Set Public URL'}
          </button>
        )
      }
    >
      <Address>{r.from}</Address> <span className="badge">{KIND_NAMES[r.kind]}</span>
      {r.outcome === 'redirected' && (
        <>
          {' '}
          <span className={`badge${r.status === 302 ? ' amber' : ''}`}>{r.status === 302 ? 'Temporary (302)' : 'Permanent (301)'}</span>
          {r.via && (
            <>
              {' '}
              <span className="badge amber">Chain</span>
            </>
          )}
        </>
      )}
      {r.expected && (
        <>
          {' '}
          <span className="badge amber">Different {r.expected.item}</span>
        </>
      )}
      <span className="health-hint">{detail(r)}</span>
      {r.expected && <span className="health-hint">{expectedHint(r.expected)}</span>}
      {r.via && (
        <span className="health-hint">
          Your redirect gets there through {r.via.hops === 1 ? 'another old address' : `${r.via.hops} other old addresses`}, starting with{' '}
          <Address>{r.via.first}</Address>. In Redirects, send it straight to where it ends, so it keeps working if one of them changes.
        </span>
      )}
    </HealthRow>
  );
}

/** An address reads left to right whichever way the editor does (#5925). */
const Address = ({ children }: { children: string }) => <code dir="ltr">{children}</code>;

/** Which item an address was imported for, and where it is now (#6100). */
function expectedHint(e: ExpectedItem): ReactNode {
  if (e.gone)
    return e.title
      ? `It was imported for ${e.title}, a ${e.item} that is no longer in the project.`
      : `It was imported for a ${e.item} that is no longer in the project.`;
  if (e.at === undefined) return `It was imported for ${e.title}, which has no page of its own now.`;
  return e.draft || e.scheduled ? (
    <>
      It was imported for {e.title}, {e.draft ? 'a draft' : 'scheduled'} at <Address>{e.at}</Address>.
    </>
  ) : (
    <>
      It was imported for {e.title}, now at <Address>{e.at}</Address>.
    </>
  );
}

/** Where an address leads, or why nowhere. */
function detail(r: ParityRow): ReactNode {
  const there = r.to !== undefined ? <Address>{r.to}</Address> : 'an address';
  if (r.outcome === 'matched' && r.expected)
    return r.title ? `${r.title} is at this address now.` : 'Something else is at this address now.';
  if (r.outcome === 'matched') return r.title ? `${r.title} is at the same address.` : 'It is at the same address.';
  if (r.outcome === 'redirected')
    return r.title && !isExternalRedirect(r.to ?? '') ? (
      <>
        Goes to {r.title} at {there}.
      </>
    ) : (
      <>Goes to {there}.</>
    );
  switch (r.reason) {
    case 'outside':
      return 'It is outside the folder the website is published in, so the website can’t answer it.';
    case 'query':
      return 'Only its query (the part after “?”) says what it was, and the website’s addresses have none.';
    case 'draft':
      return r.title
        ? `It leads to ${r.title}, a draft. It works once that is published.`
        : 'It leads to a draft. It works once that is published.';
    case 'scheduled':
      return `It leads to ${r.title ?? 'an entry'}, which is scheduled. It works from the first publish after its time.`;
    case 'missing':
      return <>Its redirect leads to {there}, where the website has nothing.</>;
    case 'pending':
      return <>Its redirect leads to {there}, which has nothing to show until a post there is published.</>;
    case 'feed-url':
      return <>Its redirect leads to {there}, the RSS feed, which the website makes only once it has a full Public URL, domain included.</>;
    case 'feed-entries':
      return (
        <>
          Its redirect leads to {there}, the RSS feed, which has nothing to list yet. Publish a post that has its own page, in a collection
          that is in the feed and has no password.
        </>
      );
    case 'case':
      return <>The website has {there}, with different capital letters. Many hosts treat that as another address.</>;
    case 'loop':
      return 'Its redirect goes round a loop of old addresses and never arrives.';
    case 'invalid':
      return <>Its redirect leads to {there}, which isn’t an address the site can have.</>;
    default:
      return 'No page, entry or redirect is at this address.';
  }
}
