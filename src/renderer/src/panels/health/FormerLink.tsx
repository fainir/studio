import { useId, useMemo, useState } from 'react';
import type { Diagnostic } from '@shared/api';
import type { ProjectState } from '@shared/types';
import { isDraftPage } from '@engine/published-state';
import { formerPage, pageAtAddress } from '@shared/former-pages';
import { commitOps, getState, shownAt } from '../../store';
import { saveOpenPost } from '../../lib/post-draft';
import { formerLinkPlaces, repointFormerLinks } from '../../lib/former-links';
import { PagePicker } from '../prop-editors/link-editor';

/**
 * A page for a link a redesign left going nowhere (#5933): chosen here, then given to the links this finding is about, or
 * to every link that went to the same page. It starts at the page now at the earlier one's address, when there is one.
 */
export function FormerLinkFix({
  state,
  d,
  formerId,
  onFixed
}: {
  state: ProjectState;
  d: Diagnostic;
  formerId: string;
  /** Said once the links are changed, with the edit to undo. */
  onFixed: (text: string, r: { entryId?: string; revision: number; workspaceKey: string }) => void;
}) {
  const id = useId();
  const pages = state.site.pageOrder.filter((p) => Object.hasOwn(state.pages, p) && !isDraftPage(state, state.pages[p]));
  const former = formerPage(state, formerId);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const there = former && pageAtAddress(state, former.route);
  const pageId = picked && pages.includes(picked) ? picked : there && pages.includes(there) ? there : '';
  const { kind, id: holder } = d.owner ?? {};
  const { here, elsewhere } = useMemo(
    () => formerLinkPlaces(state, formerId, kind && holder ? { kind, id: holder } : undefined),
    [state, formerId, kind, holder]
  );
  if (!here) return <span className="health-hint">This collection is synced from an external source, so change the link there.</span>;
  const apply = async (everywhere: boolean) => {
    const opening = getState().snapshot?.workspaceKey;
    setBusy(true);
    try {
      // What is typed in the writer goes in first, so the choice is made on the text as it is now.
      if (!(await saveOpenPost())) return;
      const snap = getState().snapshot;
      if (!snap || snap.workspaceKey !== opening || !Object.hasOwn(snap.state.pages, pageId)) return;
      const ops = repointFormerLinks(snap.state, formerId, pageId, everywhere ? undefined : d.owner);
      if (!ops.length) return;
      const title = snap.state.pages[pageId].title;
      const r = await commitOps(ops, `Link to ${title}`, undefined, snap.revision);
      if (!r?.ok) return;
      onFixed(`${everywhere ? `Every link to ${former?.title ?? 'that page'} goes` : 'The link goes'} to ${title} now.`, r);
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
