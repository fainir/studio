import { useId, useMemo, useState } from 'react';
import type { Diagnostic } from '@shared/api';
import type { ProjectState } from '@shared/types';
import { isDraftPage } from '@engine/published-state';
import { formerPage, pageAtAddress } from '@shared/former-pages';
import { CONTENT_MODE_UNLOCK } from '@shared/content-mode';
import { commitOps, getState, shownAt, toast } from '../../store';
import { OPEN_ENTRY_NOT_SAVED } from '../../lib/actions';
import { saveOpenPost } from '../../lib/post-draft';
import { formerLinkPlaces, repointFormerLinks } from '../../lib/former-links';
import { PagePicker } from '../prop-editors/link-editor';

/** The pages a link can go to on the website: a link to a draft shows as plain words there. */
const publishedPages = (state: ProjectState) =>
  state.site.pageOrder.filter((p) => Object.hasOwn(state.pages, p) && !isDraftPage(state, state.pages[p]));

/**
 * A page for a link a redesign left going nowhere (#5933): chosen here, then given to the links this finding is about, or
 * to every link that went to the same page. It starts at the page now at the earlier one's address, when there is one.
 */
export function FormerLinkFix({
  state,
  d,
  formerId,
  onStart,
  onFixed
}: {
  state: ProjectState;
  d: Diagnostic;
  formerId: string;
  /** As the links are about to change, while the row is still there; what it returns is called if they don’t. */
  onStart: () => () => void;
  /** Said once the links are changed, with the edit to undo. */
  onFixed: (text: string, r: { entryId?: string; revision: number; workspaceKey: string }) => void;
}) {
  const id = useId();
  const pages = publishedPages(state);
  const former = formerPage(state, formerId);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const there = former && pageAtAddress(state, former.route);
  const pageId = picked && pages.includes(picked) ? picked : there && pages.includes(there) ? there : '';
  const { here, elsewhere } = useMemo(() => formerLinkPlaces(state, formerId, d), [state, formerId, d]);
  if (!here)
    return (
      <span className="health-hint">
        {d.owner?.kind === 'entry' ? 'This collection is synced from an external source, so change the link there.' : CONTENT_MODE_UNLOCK}
      </span>
    );
  const apply = async (everywhere: boolean) => {
    const opening = getState().snapshot?.workspaceKey;
    setBusy(true);
    try {
      // What is typed in the writer goes in first, so the choice is made on the text as it is now.
      if (!(await saveOpenPost())) return void toast(OPEN_ENTRY_NOT_SAVED, 'error');
      const snap = getState().snapshot;
      if (!snap || snap.workspaceKey !== opening || !publishedPages(snap.state).includes(pageId)) return;
      const ops = repointFormerLinks(snap.state, formerId, pageId, everywhere ? undefined : d);
      if (!ops.length) return;
      const title = snap.state.pages[pageId].title;
      const stay = onStart();
      const r = await commitOps(ops, `Link to ${title}`, undefined, snap.revision);
      if (!r?.ok) return stay();
      onFixed(
        `${everywhere ? `Every link to ${former?.title ?? 'that page'} that can be changed here goes` : 'The link goes'} to ${title} now.`,
        r
      );
      await shownAt(r.revision, r.workspaceKey, 15_000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="health-former-link">
      <label className="health-places-label" htmlFor={`${id}-page`}>
        Page to link to
      </label>
      <PagePicker state={state} value={pageId} label="Page to link to" id={`${id}-page`} pages={pages} onPick={setPicked} />
      {pageId && (
        <div className="health-former-link-apply">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void apply(false)}>
            Change here
          </button>
          {elsewhere && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void apply(true)}>
              Change everywhere
            </button>
          )}
        </div>
      )}
    </div>
  );
}
