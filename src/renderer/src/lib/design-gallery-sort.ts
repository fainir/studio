/**
 * The order a gallery of designs is in (#5149, #5675), the same wherever the gallery is shown, so the Themes view and New
 * project's first step list the same designs in the same order under the same Sort control: Hot until another is
 * chosen, once there are two designs to order, Newest offered while some design has a date and Top picks while some
 * theme has a rating. One that goes (the designs changed) is Hot again once no check is under way, so a check that brings
 * it back finds it as it was. A search in the Hot or Top picks order puts the designs it finds the closest first
 * (rankGallery), and among those that match as well as each other the hotter or higher rated theme first (#5566); an
 * order by name or newest first is kept as chosen.
 *
 * The order chosen is one for the session, shared by every gallery and by Home's designs (useDesignSort): an order
 * chosen on Home is the one the Themes view opens in, and back again.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { rankGallery, type Design, type GalleryMatches } from './design-gallery';
import { DESIGN_SORTS, hasDesignDates, hasDesignRatings, sortDesigns, type DesignDiscovery, type DesignSort } from './design-order';

let chosenSort: DesignSort = 'hot';
const sortWatchers = new Set<() => void>();

/** Choose the order every gallery and Home's designs are in, for the rest of the session. */
export function setDesignSort(sort: DesignSort) {
  if (sort === chosenSort) return;
  chosenSort = sort;
  sortWatchers.forEach((changed) => changed());
}

/** The order chosen for the session: Hot until another is chosen. */
export function useDesignSort(): DesignSort {
  return useSyncExternalStore(
    (changed) => {
      sortWatchers.add(changed);
      return () => sortWatchers.delete(changed);
    },
    () => chosenSort,
    () => chosenSort
  );
}

export function useGallerySort({
  designs,
  found,
  discovery,
  checking,
  matches
}: {
  designs: readonly Design[];
  found: readonly Design[];
  discovery: DesignDiscovery;
  checking: boolean;
  matches: GalleryMatches | null;
}) {
  const chosen = useDesignSort();
  const setSort = setDesignSort;
  const options = useMemo<readonly DesignSort[]>(
    () =>
      designs.length > 1
        ? DESIGN_SORTS.filter(
            (s) => (s !== 'newest' || hasDesignDates(designs, discovery)) && (s !== 'top' || hasDesignRatings(designs, discovery))
          )
        : ['hot'],
    [designs, discovery]
  );
  const gone = !options.includes(chosen);
  useEffect(() => {
    if (!checking && gone) setSort('hot');
  }, [checking, gone]);
  const sort = gone ? 'hot' : chosen;
  const ordered = useMemo(() => {
    // Hot is worked out at the time the order is: a new theme's lift fades over weeks, never while the gallery is open.
    const sorted = sortDesigns(found, sort, discovery, { search: !!matches, now: Date.now() });
    return (sort === 'hot' || sort === 'top') && matches ? rankGallery(sorted, matches) : sorted;
  }, [found, sort, discovery, matches]);
  return { sort, options, setSort, ordered };
}
