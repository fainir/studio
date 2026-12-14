import { useId, useRef, useState } from 'react';
import type { ProjectState } from '@shared/types';
import { followsPageOrder } from '@engine/header-order';
import { HEADER_MENU_ORDERS, matchHeaderMenuOrder, setHeaderMenuOrder, type HeaderMenuOrder } from '../lib/header-menu-order';
import { headerOrderDifferences, menuOrderNote } from '../lib/page-navigation';

/**
 * The header menu's order, chosen over its links in the Inspector: Own order, or Follow page order. Choosing Follow
 * on a menu in another order first shows it as it is and as it will be (setHeaderMenuOrder). While the menu keeps its
 * own order, one note under it says whether that is Pages' order now or where it first parts from it, with a one-off
 * match in the same lines (#5926), so the author never compares two lists by eye and the list below stays where it
 * was as a move makes the two differ. Any other places it differs are listed on asking. The select is described by
 * the sentence alone, not the buttons after it. Following, the list's own note says how (`lockedNoteId`), and describes it.
 */
export function HeaderMenuOrderSelect({ state, nodeId, lockedNoteId }: { state: ProjectState; nodeId: string; lockedNoteId?: string }) {
  const id = useId();
  const hintId = useId();
  const [busy, setBusy] = useState(false);
  const [matching, setMatching] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const moreId = useId();
  const select = useRef<HTMLSelectElement>(null);
  const value: HeaderMenuOrder = followsPageOrder(state) ? 'follow' : 'own';
  const differs = value === 'own' ? headerOrderDifferences(state, nodeId) : [];
  const more = differs.length - 1;
  const describedBy = value === 'follow' ? lockedNoteId : hintId;
  return (
    <>
      <div className="insp-link-row header-menu-order">
        <label className="insp-link-sub" htmlFor={id}>
          Order
        </label>
        <select
          ref={select}
          id={id}
          className="select sm grow"
          value={value}
          aria-busy={busy || undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            if (busy) return;
            setBusy(true);
            void setHeaderMenuOrder(e.target.value as HeaderMenuOrder).finally(() => setBusy(false));
          }}
        >
          {HEADER_MENU_ORDERS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      {value === 'own' && (
        <p className="insp-note muted header-menu-differs">
          {differs.length ? (
            <>
              <span id={hintId}>{menuOrderNote(differs[0], true)}.</span>{' '}
              {more > 0 && (
                <>
                  <button
                    type="button"
                    className="link-btn"
                    aria-expanded={showAll}
                    aria-controls={moreId}
                    onClick={() => setShowAll((v) => !v)}
                  >
                    {more} more {more === 1 ? 'difference' : 'differences'}
                  </button>{' '}
                </>
              )}
              <button
                type="button"
                className="link-btn header-menu-match"
                aria-busy={matching || undefined}
                onClick={() => {
                  if (matching) return;
                  setMatching(true);
                  // Matched, the button goes with the difference it answered: focus goes to the Order it sits under.
                  void matchHeaderMenuOrder()
                    .then((done) => done && select.current?.focus())
                    .finally(() => setMatching(false));
                }}
              >
                Match Pages order
              </button>
            </>
          ) : (
            <span id={hintId}>Page links are in Pages order. {HEADER_MENU_ORDERS[0].hint}</span>
          )}
        </p>
      )}
      {/* The other places the menu parts from Pages, each said the same way, on asking (#5926). */}
      {more > 0 && (
        <ul className="insp-note muted header-menu-differences" id={moreId} hidden={!showAll}>
          {differs.slice(1).map((d) => (
            <li key={d.under ?? 'top'}>{menuOrderNote(d, true)}</li>
          ))}
        </ul>
      )}
    </>
  );
}
