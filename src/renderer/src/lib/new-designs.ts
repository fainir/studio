/**
 * The designs Welcome shows (#5151) and whether the theme catalogue has New designs the person hasn't seen in the Themes
 * view yet (#5149). Worked out over the designs the Themes view would show, from the same choices and starting points
 * the engine has refused, so a kit only the catalogue's newest release has, which an installed older release doesn't
 * show, never holds the New mark on, and in its Hot order, so Welcome leads with what the Themes view leads with.
 *
 * It reads the catalogue as the app last verified it, and follows each change, without checking it: the app's own checks
 * keep it current (Welcome on show asks for one, #5138). Nothing here waits on them: Welcome's projects never do.
 */
import { useMemo } from 'react';
import type { Design } from './design-gallery';
import { blankTheme, designThemes, galleryDesigns } from './design-gallery';
import type { DesignPick } from './design-gallery-state';
import {
  designDiscovery,
  hasDesignDates,
  hasDesignRatings,
  hasUnseenDesigns,
  newDesignKeys,
  sortDesigns,
  type DesignSort
} from './design-order';
import { useDesignSort } from './design-gallery-sort';
import { useSeenDesigns } from './design-seen';
import { useProjectThemes } from './project-themes';
import { useRefusedStarters } from './starter-refusals';

export interface WelcomeDesigns {
  /** Every design the Themes view would show, in its Hot order: empty until the catalogue has been read. */
  designs: readonly Design[];
  /** The designs the catalogue features, by key: those Welcome leads with, in the curated order `designs` has them in. */
  featured: ReadonlySet<string>;
  /** The designs marked New in the Themes view (newDesignKeys), by key. */
  fresh: ReadonlySet<string>;
  /** Some New design hasn't been shown in the Themes view yet: its entry says so. */
  unseen: boolean;
  /**
   * There are no designs to show yet, but some may come: the catalogue hasn't been read, or this launch's first check of
   * it is still to answer. Once this is false with no designs, there is nothing to show (offline with no saved copy).
   */
  pending: boolean;
  /** A blank site, opened in the Themes view as its gallery's Start from a blank site opens it; null with no theme to make one. */
  blank: DesignPick | null;
  /**
   * The orders Home offers its designs in: the Themes view's, Newest while some design has a date and Top picks while
   * some theme has a rating, but never Name, whose first few designs of the alphabet say nothing of the catalogue.
   */
  sorts: readonly DesignSort[];
  /** The order chosen (the session's, design-gallery-sort.ts), Hot where Home doesn't offer the one chosen elsewhere. */
  sort: DesignSort;
  /** Every design in the order chosen, where it is another than Hot: Home shows the first of them. */
  ordered?: readonly Design[];
}

const NONE: readonly Design[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();
const HOT_ONLY: readonly DesignSort[] = ['hot'];

export function useWelcomeDesigns(): WelcomeDesigns {
  const { themes, view } = useProjectThemes({ passive: true });
  const refused = useRefusedStarters();
  const seen = useSeenDesigns();
  const chosen = useDesignSort();
  return useMemo(() => {
    if (!themes)
      return { designs: NONE, featured: NO_KEYS, fresh: NO_KEYS, unseen: false, pending: true, blank: null, sorts: HOT_ONLY, sort: 'hot' };
    const discovery = designDiscovery(view);
    // Leave the saved catalog browsable in Themes, but lead with sites that can actually be made on Welcome.
    const offered = designThemes(view?.unreachable ? themes.choices.filter((c) => c.kind === 'installed') : themes.choices, { refused });
    const now = Date.now();
    const designs = sortDesigns(galleryDesigns(offered), 'hot', discovery, { now });
    const blankFrom = blankTheme(offered, undefined, themes.canDownload);
    const sorts: readonly DesignSort[] =
      designs.length > 1
        ? (['hot', 'newest', 'top'] as const).filter(
            (s) => (s !== 'newest' || hasDesignDates(designs, discovery)) && (s !== 'top' || hasDesignRatings(designs, discovery))
          )
        : HOT_ONLY;
    const sort = sorts.includes(chosen) ? chosen : 'hot';
    return {
      sorts,
      sort,
      ordered: sort === 'hot' ? undefined : sortDesigns(designs, sort, discovery, { now }),
      designs,
      featured: new Set(designs.filter((d) => discovery.featured.has(d.key)).map((d) => d.key)),
      fresh: newDesignKeys(designs, discovery, seen, now),
      unseen: hasUnseenDesigns(designs, discovery, seen, now),
      pending: designs.length === 0 && !!view?.unanswered,
      blank: blankFrom ? { themeId: blankFrom.id, starter: 'blank' } : null
    };
  }, [themes, view, refused, seen, chosen]);
}
