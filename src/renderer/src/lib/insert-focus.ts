import type { ElementRef } from '@shared/types';
import { getState, setState } from '../store';
import { focusInspector } from './inspector-focus';

/**
 * In a compact window the first insert can replace Insert with the Inspector. Follow a keyboard insert into
 * that panel, but only while the rail still has the focus the closing sidebar gave it. A second search on a
 * wider screen, another selection or a move elsewhere while the change saves takes precedence.
 */
export function focusInserted(ref: ElementRef) {
  const s = getState();
  if (s.leftTab || !s.dockOpen || s.rightTab !== 'inspect') return;
  focusInspector(undefined, () => {
    const now = getState();
    return (
      !now.leftTab &&
      now.dockOpen &&
      now.rightTab === 'inspect' &&
      now.selection === ref &&
      !now.modal &&
      !!document.activeElement?.matches('.rail [data-rail="insert"]')
    );
  });
}

/** Opens Insert ready to search. The panel focuses its own search field as it opens, but not when it was open
 *  already, and a button in another panel must not keep focus once Insert has taken its place. */
export function openInsertSearch() {
  openInsert(null);
}

/** Opens Insert searching for `query` (as if typed, so the panel's own search takes it); an empty one clears what it
 *  was searching for before. `key`: the one result to highlight, where others may answer the same query. */
export function openInsertSearchFor(query: string, key?: string) {
  openInsert(query, key);
}

function openInsert(query: string | null, key?: string) {
  // Asked for before the query is written below, so Enter meanwhile never adds another result.
  setState({ leftTab: 'insert', ...(query !== null ? { insertAim: key ? { key, query } : null } : {}) });
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>('.side-panel-view:not([hidden]) .insert-search input');
    if (!input) return;
    if (query !== null && input.value !== query) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.focus({ preventScroll: true });
  });
}
