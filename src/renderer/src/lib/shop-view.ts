/**
 * Which shop the canvas shows on a site with shop components and no store to read (#6474, shared/shop-view.ts): the
 * editor's sample products, or what the website shows visitors without a store. The sample banner on the page offers
 * the switch to visitors' view (generator/commerce/ShopNote.svelte); the canvas's foot then says which view is shown and
 * offers the way back, also on a page whose shop sections show nothing without a store.
 */
import { offersVisitorShop, type ShopView } from '@shared/shop-view';
import { api, getState, setState, toast, type State } from '../store';

type Seen = Pick<State, 'snapshot' | 'shopView'>;

/** The opening's own choice, or null when it has made none (another opening's is not its). */
const ownChoice = (s: Seen) => {
  const key = s.snapshot?.workspaceKey;
  return key && s.shopView?.workspaceKey === key ? s.shopView : null;
};

/** How the preview shows the open project's shop: samples, unless this opening switched to visitors' view. */
export const shownShopView = (s: Seen): ShopView => ownChoice(s)?.view ?? 'samples';

/** Whether the canvas shows the shop as visitors see it: chosen in this opening, and the site still has no store. */
export const showsVisitorShop = (s: Seen): boolean =>
  shownShopView(s) === 'visitors' && !!s.snapshot && offersVisitorShop(s.snapshot.state);

/** The view asked for and not shown yet, or null. */
export const switchingShopView = (s: Seen): ShopView | null => ownChoice(s)?.switching ?? null;

/**
 * Show the shop as `view`: the preview serves it that way, then the canvas loads its page again (its `seq`). One switch
 * at a time; one that fails keeps the view shown and says so.
 */
export async function switchShopView(view: ShopView): Promise<void> {
  const s = getState();
  const key = s.snapshot?.workspaceKey;
  if (!key) return;
  const own = ownChoice(s);
  if (own?.switching || (own?.view ?? 'samples') === view) return;
  const before = { workspaceKey: key, view: own?.view ?? ('samples' as ShopView), seq: own?.seq ?? 0 };
  setState({ shopView: { ...before, switching: view } });
  let shown: ShopView | null = null;
  try {
    shown = await api.project.setPreviewShopView(view);
  } catch {
    shown = null;
  }
  const now = getState().shopView;
  // Another project opened meanwhile: its canvas shows its own shop.
  if (!now || now.workspaceKey !== key) return;
  if (shown === view) return setState({ shopView: { workspaceKey: key, view, seq: now.seq + 1, switching: null } });
  setState({ shopView: { ...now, switching: null } });
  toast(
    view === 'visitors'
      ? 'The page couldn’t be shown as visitors see it. Try again in a moment.'
      : 'The sample products couldn’t be shown. Try again in a moment.',
    'error'
  );
}
