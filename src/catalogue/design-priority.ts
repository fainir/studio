/**
 * The one order every surface that offers designs puts them in where nothing else tells them apart (#5566, #5675): the
 * Themes gallery and New project's first step (renderer/src/lib/design-order.ts), Welcome, which reads the gallery's
 * order, and the startup finder's search_designs (agent/startup-design-tools.ts). Hot, from what the catalogue index
 * says:
 *
 * 1. the designs it features, in its curated order (#5139);
 * 2. then its rated themes, the hottest first (design-hot.ts): a theme's rating (CatalogueTheme.rating) lifted for a few
 *    weeks after it launched (CatalogueTheme.firstPublishedAt), compared exactly, so 8.92 comes before 8.91; a rating of
 *    0 is still a rating, and comes before a theme the index doesn't rate;
 * 3. then its themes in its index order, which settles equal scores and orders the unrated ones;
 * 4. then the themes it doesn't list, as they come.
 *
 * Two other orders share its steps (`order`): Top picks (`top`) orders by rating alone, highest first, with no featured
 * designs leading and no lift for a new theme; an order a person chose by name or newest first settles its ties
 * (`settled`) by the featured and index order alone, leaving ratings out.
 *
 * A theme's kits share its rating, its launch and its place, so they keep their own order. A search orders by how well
 * a design matches first, and among designs that match as well as each other by this order without the featured designs
 * leading (`featured: false`): the featured order is the catalogue's choice of what to lead with, not a closer match, and
 * a rating never lifts a weaker match. The rating is editorial priority, never a score anyone is shown.
 *
 * No React, no store, nothing of Node, so the editor and the agent both import it.
 */
import type { CatalogueFeatured } from './catalogue-index';
import { hotScore } from './design-hot';

/** What tells one design from every other: its theme's ID and its kit's. */
export const designKey = (themeId: string, kitId: string) => `${themeId}\n${kitId}`;

/** What the catalogue says that orders the designs it lists. */
export interface DesignRanks {
  /** A featured design's place in the featured order, by its key. */
  featured: ReadonlyMap<string, number>;
  /** A theme's place in the catalogue's index order, by its ID: the themes the catalogue lists. */
  themes: ReadonlyMap<string, number>;
  /** A theme's rating, by its ID: the themes the catalogue lists and rates. */
  ratings: ReadonlyMap<string, number>;
  /** When a theme launched, in milliseconds, by its ID: the themes the catalogue lists and dates (firstPublishedAt). */
  launches: ReadonlyMap<string, number>;
}

/** What the catalogue says of a theme that ranks it: its ID, its rating and when it launched. */
interface RankedTheme {
  id: string;
  rating?: number;
  firstPublishedAt?: string;
}

/** A launch date (ISO 8601) in milliseconds, or undefined when there is none or it isn't a date. */
export function launchTime(iso: string | undefined): number | undefined {
  if (iso === undefined) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : undefined;
}

/**
 * The ranks of a catalogue as it was read (ThemeCatalogueView: its featured designs, and every theme its index lists in
 * its order with its rating and launch date, `ranked`, else the themes it offers), or none without one.
 */
export function designRanks(
  view:
    | {
        themes: readonly RankedTheme[];
        featured: readonly CatalogueFeatured[];
        ranked?: readonly RankedTheme[];
      }
    | null
    | undefined
): DesignRanks {
  const featured = new Map<string, number>();
  const themes = new Map<string, number>();
  const ratings = new Map<string, number>();
  const launches = new Map<string, number>();
  if (view) {
    view.featured.forEach((f, i) => {
      const key = designKey(f.theme, f.kit);
      if (!featured.has(key)) featured.set(key, i);
    });
    (view.ranked ?? view.themes).forEach((t, i) => {
      if (themes.has(t.id)) return;
      themes.set(t.id, i);
      if (typeof t.rating === 'number' && Number.isFinite(t.rating)) ratings.set(t.id, t.rating);
      const launched = launchTime(t.firstPublishedAt);
      if (launched !== undefined) launches.set(t.id, launched);
    });
  }
  return { featured, themes, ratings, launches };
}

/** Which of the orders above, and which of its steps apply. */
export interface DesignOrderOptions {
  /** Hot (the default), Top picks, or the ties of an order a person chose (above). */
  order?: 'hot' | 'top' | 'settled';
  /** The featured order leads (Hot and settled): false among the designs a search finds as closely as each other. */
  featured?: boolean;
  /**
   * The time Hot is worked out at, in milliseconds: the clock's by default. A sort passes one time for all of its
   * comparisons (sortByPriority does), or a lift fading mid-sort could split a theme's kits.
   */
  now?: number;
}

/**
 * How two designs (by theme and kit ID) compare in the order above: negative when `a` comes first, 0 when nothing here
 * tells them apart (a stable sort then keeps the order they came in).
 */
export function compareDesigns(
  ranks: DesignRanks,
  a: { theme: string; kit: string },
  b: { theme: string; kit: string },
  { order = 'hot', featured: byFeatured = true, now = Date.now() }: DesignOrderOptions = {}
): number {
  const last = Number.MAX_SAFE_INTEGER;
  if (byFeatured && order !== 'top') {
    const featured = (ranks.featured.get(designKey(a.theme, a.kit)) ?? last) - (ranks.featured.get(designKey(b.theme, b.kit)) ?? last);
    if (featured) return featured;
  }
  if (order !== 'settled') {
    const score = (theme: string) => {
      const rating = ranks.ratings.get(theme);
      if (rating === undefined || order === 'top') return rating;
      return hotScore(rating, ranks.launches.get(theme), now);
    };
    const sa = score(a.theme);
    const sb = score(b.theme);
    // Rated before unrated, then the higher score first; never subtracted, so two close scores never round together.
    if (sa !== sb) {
      if (sa === undefined) return 1;
      if (sb === undefined) return -1;
      return sa > sb ? -1 : 1;
    }
  }
  return (ranks.themes.get(a.theme) ?? last) - (ranks.themes.get(b.theme) ?? last);
}

/** `items` in the order above, stable over the order they come in, Hot worked out at one time for all of them. */
export function sortByPriority<T>(
  items: readonly T[],
  ranks: DesignRanks,
  of: (item: T) => { theme: string; kit: string },
  options: DesignOrderOptions = {}
): T[] {
  const settled = { ...options, now: options.now ?? Date.now() };
  return items
    .map((item, i) => ({ item, i, at: of(item) }))
    .sort((x, y) => compareDesigns(ranks, x.at, y.at, settled) || x.i - y.i)
    .map((r) => r.item);
}
