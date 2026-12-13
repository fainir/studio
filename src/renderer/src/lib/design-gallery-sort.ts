/**
 * The order a gallery of designs is in (#5149), the same wherever the gallery is shown, so the Themes view and New
 * project's first step list the same designs in the same order under the same Sort control: Featured until another is
 * chosen, once there are two designs to order, and Newest offered while some design has a date. One that goes (the
 * designs changed) is Featured again once no check is under way, so a check that brings it back finds it as it was. A
 * search in the Featured order puts the designs it finds the closest first (rankGallery), and among those that match as
 * well as each other the higher rated theme first (#5566); an order chosen by hand (by name, newest first) is kept as
 * chosen.
 */
import { useEffect, useMemo, useState } from 'react';
import { rankGallery, type Design, type GalleryMatches } from './design-gallery';
import { DESIGN_SORTS, hasDesignDates, sortDesigns, type DesignDiscovery, type DesignSort } from './design-order';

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
  const [chosen, setSort] = useState<DesignSort>('featured');
  const options = useMemo<readonly DesignSort[]>(
    () => (designs.length > 1 ? DESIGN_SORTS.filter((s) => s !== 'newest' || hasDesignDates(designs, discovery)) : ['featured']),
    [designs, discovery]
  );
  const gone = !options.includes(chosen);
  useEffect(() => {
    if (!checking && gone) setSort('featured');
  }, [checking, gone]);
  const sort = gone ? 'featured' : chosen;
  const ordered = useMemo(() => {
    const sorted = sortDesigns(found, sort, discovery, { search: !!matches });
    return sort === 'featured' && matches ? rankGallery(sorted, matches) : sorted;
  }, [found, sort, discovery, matches]);
  return { sort, options, setSort, ordered };
}
