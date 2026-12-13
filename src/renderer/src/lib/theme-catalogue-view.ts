/**
 * The theme catalogue as the main process last verified it (#4985), for a surface that shows it: New project's and Site
 * styles' pickers (useProjectThemes, project-themes.ts) and App settings › Themes (#4989).
 *
 * Opened, it reads the view at once, without waiting for the network, then checks the catalogue: a connection lost
 * since the last check shows before anything is chosen to download, and the app's own first check waits a while after
 * launch. Each later change arrives as `theme-catalog:changed`. `retry` is a surface's Try again.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ThemeCatalogueView } from '@catalogue/theme-catalogue';
import { api } from '../store';
import { useOffline } from './connection';

// Home stays subscribed while Browse themes and New project are open. Reuse a view only while someone
// is following changes from main (including installs and expiry). A check still runs on each active opening.
let readers = 0;
let latest: ThemeCatalogueView | null = null;

function openingView() {
  const v = latest;
  if (v && v.index && !v.unanswered && (v.state === 'fresh' || v.state === 'stale')) {
    const now = Date.now();
    if (Date.parse(v.index.issuedAt) <= now && now < Date.parse(v.index.expiresAt)) return v;
  }
  return api.app.themeCatalogue();
}

/**
 * The view (null until it has been read), whether a check is under way, and a way to check again. `passive`: only read
 * the view and follow its changes, checking nothing on opening (a surface that only says whether there is something new,
 * Welcome's Themes entry, #5149: the app's own checks keep the view current).
 */
export function useThemeCatalogue({ passive = false }: { passive?: boolean } = {}): {
  view: ThemeCatalogueView | null;
  checking: boolean;
  retry: () => void;
} {
  const [view, setView] = useState<ThemeCatalogueView | null>(null);
  const offline = useOffline();
  const show = useCallback((v: ThemeCatalogueView) => {
    latest = v;
    setView(v);
  }, []);
  // Checks under way: one Try again pressed while another check runs keeps it checking until both have answered. The
  // opening read counts as one until it answers, so a view the catalogue sends before then (an expiry, say) isn't taken
  // for the answer while the opening check is still to come (#5141).
  const [checks, setChecks] = useState(1);
  // Counts the views the catalogue has sent: an answer to a read or a check asked for before the latest is older than it.
  const heard = useRef(0);
  // Whether the surface is still open: an answer that arrives once it has closed changes nothing.
  const open = useRef(true);
  const check = useCallback(() => {
    const asked = heard.current;
    setChecks((n) => n + 1);
    void Promise.resolve()
      .then(() => api.app.checkThemeCatalogue())
      .then(
        (v) => open.current && heard.current === asked && show(v),
        () => undefined
      )
      .finally(() => open.current && setChecks((n) => n - 1));
  }, [show]);
  useEffect(() => {
    readers++;
    let gone = false;
    open.current = true;
    const off = api.on('theme-catalog:changed', (v) => {
      heard.current++;
      show(v);
    });
    const asked = heard.current;
    void Promise.resolve()
      // Asked only if still open by now: React's development replay of this effect asks once, not twice.
      .then(() => (gone ? null : openingView()))
      .then(
        (v) => {
          if (gone || !v) return;
          if (heard.current === asked) show(v);
          if (v.canCheck && !passive && navigator.onLine !== false) check();
        },
        (e: unknown) => {
          // The installed themes are offered all the same, with Try again.
          if (gone || heard.current !== asked) return;
          const reason = `The theme catalog could not be read: ${e instanceof Error ? e.message : String(e)}`;
          setView({ state: 'unavailable', reason, index: null, themes: [], revoked: [], featured: [], canCheck: true });
        }
      )
      // After the opening check has started (it counts itself), and only once: React's development replay reads once.
      .finally(() => !gone && setChecks((n) => n - 1));
    return () => {
      gone = true;
      open.current = false;
      off();
      if (--readers === 0) latest = null;
    };
  }, [check, passive, show]);
  // A lost connection takes effect immediately, even with an index verified a moment ago. Automatic checks in
  // main back off after failures, so on reconnect ask now. Simultaneous asks join the same check.
  useEffect(() => {
    if (!view?.canCheck) return;
    window.addEventListener('online', check);
    return () => window.removeEventListener('online', check);
  }, [view?.canCheck, check]);
  const shown = useMemo((): ThemeCatalogueView | null => {
    if (!offline || !view || view.state === 'expired') return view;
    const reason = 'This computer is offline.';
    return view.state === 'fresh' || view.state === 'stale'
      ? { ...view, state: 'stale', reason, unreachable: true, unanswered: undefined }
      : { ...view, reason, unreachable: true, unanswered: undefined };
  }, [view, offline]);
  return { view: shown, checking: checks > 0, retry: check };
}
