/**
 * The canvas's switch between sample products and what visitors see on a site with no store (#6474,
 * src/renderer/src/lib/shop-view.ts): the view is the opening's once the preview shows it, each switch has the canvas
 * load its page again, one that fails keeps the view shown, and another opening shows samples.
 */
import { describe, expect, it, vi } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import type { ProjectSnapshot } from '@shared/api';
import type { ShopView } from '@shared/shop-view';

type Choice = { workspaceKey: string; view: ShopView; seq: number; switching: ShopView | null } | null;
type Seen = { snapshot: ProjectSnapshot | null; shopView: Choice };

describe('switching the shop the canvas shows', () => {
  it('shows visitors’ view once the preview does, and the samples again, each switch loading the page again', async () => {
    const asked: unknown[] = [];
    let answer: (view: unknown) => unknown = (view) => view;
    let release: () => void = () => {};
    let held: Promise<void> | null = null;
    vi.stubGlobal('window', {
      builder: {
        project: {
          setPreviewShopView: async (view: unknown) => {
            asked.push(view);
            if (held) await held;
            return answer(view);
          }
        }
      }
    });
    try {
      // The editor's store is DOM code, outside this test project's types: loaded by path.
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { getState, setState } = (await load('../../src/renderer/src/store')) as {
        getState: () => Seen & { toasts: Array<{ text: string }> };
        setState: (s: Record<string, unknown>) => void;
      };
      const { shownShopView, showsVisitorShop, switchShopView, switchingShopView } = (await load(
        '../../src/renderer/src/lib/shop-view'
      )) as {
        shownShopView: (s: Seen) => ShopView;
        showsVisitorShop: (s: Seen) => boolean;
        switchingShopView: (s: Seen) => ShopView | null;
        switchShopView: (view: ShopView) => Promise<void>;
      };
      const state = createStarterState('showcase', 'Bakery', false, 'foundation');
      setState({ snapshot: { state, revision: 1, workspaceKey: 'w1' } as unknown as ProjectSnapshot, shopView: null });
      expect([shownShopView(getState()), showsVisitorShop(getState())]).toEqual(['samples', false]);

      // Shown only once the preview says it serves it, and one switch at a time.
      held = new Promise((done) => (release = done));
      const going = switchShopView('visitors');
      expect(switchingShopView(getState())).toBe('visitors');
      expect(shownShopView(getState())).toBe('samples');
      await switchShopView('visitors');
      expect(asked).toEqual(['visitors']);
      release();
      held = null;
      await going;
      expect(getState().shopView).toEqual({ workspaceKey: 'w1', view: 'visitors', seq: 1, switching: null });
      expect(showsVisitorShop(getState())).toBe(true);

      // A preview that could not show the samples keeps visitors' view, says so, and loads nothing again.
      answer = () => null;
      const toasts = getState().toasts.length;
      await switchShopView('samples');
      expect(getState().shopView).toEqual({ workspaceKey: 'w1', view: 'visitors', seq: 1, switching: null });
      expect(getState().toasts.length).toBe(toasts + 1);
      answer = (view) => view;
      await switchShopView('samples');
      expect(getState().shopView).toEqual({ workspaceKey: 'w1', view: 'samples', seq: 2, switching: null });

      // Connected to a store, the site has no visitors' view to show; another opening starts with samples.
      await switchShopView('visitors');
      const connected = structuredClone(state);
      connected.site.shopify = { connectionId: 'demo', provider: 'shopify', mode: 'mock', shopDomain: 'mock.shop', apiVersion: '2026-10' };
      setState({ snapshot: { state: connected, revision: 2, workspaceKey: 'w1' } as unknown as ProjectSnapshot });
      expect([shownShopView(getState()), showsVisitorShop(getState())]).toEqual(['visitors', false]);
      setState({ snapshot: { state, revision: 1, workspaceKey: 'w2' } as unknown as ProjectSnapshot });
      expect([shownShopView(getState()), showsVisitorShop(getState()), switchingShopView(getState())]).toEqual(['samples', false, null]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
