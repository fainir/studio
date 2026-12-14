/**
 * The header menu's order setting (engine/header-order.ts), as the Inspector's header menu and the Pages panel's
 * order note both offer it: Own order, where the menu keeps the order the author gave it, or Follow page order.
 */
import { followsPageOrder } from '@engine/header-order';
import { commitOps, confirmDialog, getState, toast, undoAction } from '../store';
import { headerOrderPlan, headerOrderPreview } from './page-navigation';
import { aiChanging } from './blocked';

export type HeaderMenuOrder = 'own' | 'follow';

export const HEADER_MENU_ORDERS: ReadonlyArray<{ value: HeaderMenuOrder; label: string; hint: string }> = [
  { value: 'own', label: 'Own order', hint: 'Moving a page in Pages doesn’t change this menu.' },
  {
    value: 'follow',
    label: 'Follow page order',
    hint: 'Page links follow the order in Pages and stay in their submenus. Other links stay in place.'
  }
];

/** Why a menu that follows the pages offers no move of its own. */
export const FOLLOWING_MOVE_NOTE = `${HEADER_MENU_ORDERS[1].hint} To move links yourself, choose Own order.`;

/**
 * Put the header menu's page links in Pages order once, keeping its own order from then on: every other link stays
 * where it is, and each submenu stays whole (headerOrderPlan). One change with an Undo. Resolves to whether it changed.
 */
export async function matchHeaderMenuOrder(): Promise<boolean> {
  const now = getState().snapshot;
  const plan = now && headerOrderPlan(now.state);
  if (!now || !plan) return false;
  if (now.aiBusy) {
    toast(aiChanging('match the header menu to the page order'), 'info');
    return false;
  }
  // Against the project the plan was made from: one that has changed since is planned again.
  const r = await commitOps(plan.ops, 'Match header menu to page order', undefined, now.revision);
  if (!r || getState().snapshot?.workspaceKey !== r.workspaceKey) return false;
  toast('The header menu now lists its pages in the same order as Pages.', 'info', undoAction(r));
  return true;
}

/**
 * Choose the header menu's order. Following the pages when the menu's page links are in another order first shows
 * the menu as it is and as it will be, as the one-off match does; confirmed, the setting and the new order are one
 * change with an Undo, made only to the project that was shown. Resolves to whether the setting changed.
 */
export async function setHeaderMenuOrder(mode: HeaderMenuOrder): Promise<boolean> {
  const now = getState().snapshot;
  if (!now || followsPageOrder(now.state) === (mode === 'follow')) return false;
  if (now.aiBusy) {
    toast(aiChanging('choose the header menu’s order'), 'info');
    return false;
  }
  const preview = mode === 'follow' ? headerOrderPreview(now.state) : null;
  if (preview?.changed) {
    const ok = await confirmDialog({
      title: 'Make the header menu follow the page order?',
      body: 'Its links to pages move into the same order as Pages now, and move with the pages from then on.',
      confirmLabel: 'Follow page order',
      cancelLabel: 'Keep own order',
      compare: [
        { label: 'Current order', items: preview.before },
        { label: 'New order', items: preview.after }
      ],
      details: [
        { kind: 'keep', text: 'Other links stay where they are, and each submenu stays whole.' },
        { kind: 'undo', text: 'You can undo this.' }
      ]
    });
    // Answered for this project: one opened meanwhile was never shown.
    if (!ok || getState().snapshot?.workspaceKey !== now.workspaceKey) return false;
  }
  const label = mode === 'follow' ? 'Header menu follows page order' : 'Header menu keeps its own order';
  // Following is decided on the menu as it was read (shown, or already in order): a project that has changed since is
  // chosen again, so a reorder still saving never moves the menu unseen.
  const r = await commitOps(
    [{ type: 'site.update', headerMenuOrder: mode }],
    label,
    undefined,
    mode === 'follow' ? now.revision : undefined
  );
  if (!r || getState().snapshot?.workspaceKey !== r.workspaceKey) return false;
  toast(
    mode === 'follow'
      ? preview?.changed
        ? 'The header menu now follows the page order, and lists its pages in the same order as Pages.'
        : 'The header menu now follows the page order.'
      : 'The header menu now keeps its own order.',
    'info',
    undoAction(r)
  );
  return true;
}
