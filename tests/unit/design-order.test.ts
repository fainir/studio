/**
 * The Themes view's order and New marks (#5149, renderer/src/lib/design-order.ts): Hot (the catalogue's featured
 * designs, then its index order, installed or not), Newest (when a design first appeared) and Name; a design New since
 * the view was last opened, or recently, and never the whole catalogue on a first run. And the record of what the view
 * has shown (design-seen.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchDesigns } from '@catalogue/design-search';
import { SITE_TYPES } from '@catalogue/content';
import { SCHEMA_VERSION } from '@shared/types';
import { getTheme } from '@catalogue/index';
import { PACK_FORMAT } from '@catalogue/pack';
import { catalogueEntries, type ThemeCatalogueEntry } from '@catalogue/theme-catalogue';
import type { ProjectThemeChoice } from '@catalogue/theme-choices';
import {
  designKey,
  designThemes,
  filterGallery,
  galleryMatches,
  galleryDesigns,
  galleryThemes,
  rankGallery,
  type Design
} from '../../src/renderer/src/lib/design-gallery';
import {
  designDebut,
  designDiscovery,
  hasDesignDates,
  hasDesignRatings,
  hasUnseenDesigns,
  listedDesignKeys,
  NEW_DESIGN_DAYS,
  newDesignKeys,
  sortDesigns
} from '../../src/renderer/src/lib/design-order';
import { markDesignsSeen, seenDesigns, subscribeSeenDesigns } from '../../src/renderer/src/lib/design-seen';
import { galleryCatalogue } from './fixtures/gallery-catalogue';

const NOW = new Date('2026-12-09T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const app = { version: '0.1.0', format: PACK_FORMAT, schemaVersion: SCHEMA_VERSION };
const foundation: ProjectThemeChoice = { kind: 'installed', theme: getTheme('foundation') };

/** The large signed catalogue as the gallery sees it, with Foundation installed (a theme the catalogue doesn't list). */
function catalogue() {
  const { index } = galleryCatalogue(NOW);
  const entries = catalogueEntries(index, app, NOW, { packs: [], committed: new Set() });
  const view = { themes: entries, featured: index.featured ?? [] };
  const choices: ProjectThemeChoice[] = entries.map((theme) => ({ kind: 'available', theme, release: theme.releases[0] }));
  const designs = galleryDesigns(designThemes([foundation, ...choices]));
  return { view, entries, designs, discovery: designDiscovery(view) };
}

const keys = (designs: readonly Design[]) => designs.map((d) => `${d.theme.id}/${d.kit.id}`);

describe('the order of the Themes view (#5149)', () => {
  const { view, designs, discovery } = catalogue();
  const foundationKits = designs.filter((d) => d.theme.id === 'foundation');

  it('leads Hot with the catalogue’s featured designs, passing over one it doesn’t show, then its index order', () => {
    // In whatever order the themes come, the catalogue's order wins; each theme's kits keep their own.
    const themeIds = [...new Set(designs.map((d) => d.theme.id))].reverse();
    const shuffled = themeIds.flatMap((id) => designs.filter((d) => d.theme.id === id));
    const sorted = sortDesigns(shuffled, 'hot', discovery);
    expect(keys(sorted)).toEqual(keys(sortDesigns(designs, 'hot', discovery)));
    expect(sorted).toHaveLength(designs.length);
    // Harbor's Gallery is featured but retired: no card, so it is passed over.
    expect(keys(sorted.slice(0, 6))).toEqual([
      'atlas/conference',
      'harbor/restaurant',
      'quill/magazine',
      'meadow/wedding',
      'cinder/photographer',
      'juniper/architect'
    ]);
    // Then each theme in the index's order, its kits in their own order, the featured ones already placed.
    const rest = sorted.slice(6, sorted.length - foundationKits.length);
    const themeOrder = view.themes.map((t) => t.id);
    const positions = rest.map((d) => themeOrder.indexOf(d.theme.id));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    const harbor = designs.filter((d) => d.theme.id === 'harbor' && d.kit.id !== 'restaurant');
    expect(keys(rest.filter((d) => d.theme.id === 'harbor'))).toEqual(keys(harbor));
  });

  it('never pins an installed theme above the catalogue: one it doesn’t list follows, one it does takes its place', () => {
    const sorted = sortDesigns(designs, 'hot', discovery);
    // Installed Foundation comes first in the gallery's own order, and last here: the catalogue doesn't list it.
    expect(designs[0].theme.id).toBe('foundation');
    expect(keys(sorted.slice(-foundationKits.length))).toEqual(keys(foundationKits));
    // Listed by the catalogue, and with one of its kits featured third, Foundation is sorted as any theme is.
    const kit = foundationKits[0].kit.id;
    const listed: ThemeCatalogueEntry = { ...view.themes[0], id: 'foundation', name: 'Foundation', kitDebuts: [] };
    listed.releases = [
      { ...listed.releases[0], offers: { ...listed.releases[0].offers, siteKits: [{ ...listed.releases[0].offers.siteKits[0], id: kit }] } }
    ];
    const withFoundation = designDiscovery({
      themes: [...view.themes, listed],
      featured: [...view.featured.slice(0, 2), { theme: 'foundation', kit }, ...view.featured.slice(2)]
    });
    expect(keys(sortDesigns(designs, 'hot', withFoundation).slice(0, 3))).toEqual([
      'atlas/conference',
      'harbor/restaurant',
      `foundation/${kit}`
    ]);
  });

  it('sorts Newest by when each design first appeared, its kit’s date else its theme’s, the undated last in Hot order', () => {
    const sorted = sortDesigns(designs, 'newest', discovery);
    const dates = sorted.map((d) => designDebut(d, discovery));
    const dated = dates.filter((d): d is number => d !== undefined);
    expect(dated).toEqual([...dated].sort((a, b) => b - a));
    // Every dated design comes before every undated one.
    expect(dates.slice(0, dated.length).every((d) => d !== undefined)).toBe(true);
    expect(keys(sorted.slice(0, 3))).toEqual(['harbor/studio', 'meadow/wedding', 'harbor/bakery']);
    // Cinder dates its kits but not Tattoo studio, which may have come after it: no date. Lumen dates none of its
    // kits: each takes the theme's, 30 days ago.
    const tattoo = designs.find((d) => d.key === designKey('cinder', 'tattoo'))!;
    expect(designDebut(tattoo, discovery)).toBeUndefined();
    const boutique = designs.find((d) => d.key === designKey('lumen', 'boutique'))!;
    expect(designDebut(boutique, discovery)).toBe(NOW.getTime() - 30 * DAY);
    // The undated (Juniper, Quill, Tidal and Foundation) keep the Hot order among themselves.
    const undated = sorted.slice(dated.length);
    expect(keys(undated)).toEqual(keys(sortDesigns(undated, 'hot', discovery)));
    expect(undated.map((d) => d.key)).toContain(designKey('juniper', 'architect'));
  });

  it('sorts by Name, then by theme, ignoring case and accents', () => {
    const sorted = sortDesigns(designs, 'name', discovery);
    const names = sorted.map((d) => d.kit.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })));
    expect(sorted[0].kit.name).toBe('Accountant');
  });

  it('orders numbers in names naturally across case and accent differences', () => {
    const named = ['Cafe 12', 'Café 3', 'cafe 10', 'CAFE 2'].map((name, i) => ({
      ...designs[i],
      kit: { ...designs[i].kit, name }
    }));
    expect(sortDesigns(named, 'name', discovery).map((d) => d.kit.name)).toEqual(['CAFE 2', 'Café 3', 'cafe 10', 'Cafe 12']);
  });

  it('sorts a catalogue without discovery details sensibly: the index’s order, its installed themes after', () => {
    const plain = designDiscovery({ themes: view.themes.map(({ firstPublishedAt: _, kitDebuts: __, ...t }) => t), featured: [] });
    expect(hasDesignDates(designs, plain)).toBe(false);
    const featured = sortDesigns(designs, 'hot', plain);
    expect(keys(featured)).toEqual(keys([...designs.filter((d) => d.theme.id !== 'foundation'), ...foundationKits]));
    // With no date to go by, Newest is the Hot order; Name still sorts.
    expect(keys(sortDesigns(designs, 'newest', plain))).toEqual(keys(featured));
    expect(sortDesigns(designs, 'name', plain)[0].kit.name).toBe('Accountant');
    // No catalogue at all: the designs keep the order they come in.
    expect(keys(sortDesigns(designs, 'hot', designDiscovery(null)))).toEqual(keys(designs));
  });

  it('never dates a kit only an installed release has, whatever its theme’s date', () => {
    const kit = foundationKits[0].kit.id;
    const listed: ThemeCatalogueEntry = {
      ...view.themes[0],
      id: 'foundation',
      firstPublishedAt: new Date(NOW.getTime() - DAY).toISOString(),
      kitDebuts: []
    };
    const d = designDiscovery({ themes: [listed], featured: [] });
    // The catalogue's Foundation offers the first theme's kits, not this one: it isn't the catalogue's.
    expect(designDebut(foundationKits[0], d)).toBeUndefined();
    expect(newDesignKeys(foundationKits, d, null, NOW.getTime()).has(designKey('foundation', kit))).toBe(false);
    // Unseen, it still isn't New: the catalogue doesn't list it. Featured, it is listed.
    expect(newDesignKeys(foundationKits, d, new Set(), NOW.getTime()).has(designKey('foundation', kit))).toBe(false);
    const featuredIt = designDiscovery({ themes: [listed], featured: [{ theme: 'foundation', kit }] });
    expect(newDesignKeys(foundationKits, featuredIt, new Set(), NOW.getTime()).has(designKey('foundation', kit))).toBe(true);
  });
});

describe('the order of the Themes view by the catalogue’s ratings (#5566)', () => {
  const { view, designs, discovery } = catalogue();
  /** The catalogue as signed, its themes rated as `ratings` says (by ID) and the rest unrated. */
  const rated = (ratings: Record<string, number>) =>
    designDiscovery({ ...view, themes: view.themes.map((t) => (t.id in ratings ? { ...t, rating: ratings[t.id] } : t)) });
  const ratings = { tidal: 8.92, lumen: 8.91, juniper: 8.91, quill: 0 };
  const byTheme = (list: readonly Design[]) => [...new Set(list.map((d) => d.theme.id))];
  const labels = SITE_TYPES.map((t) => t.charAt(0).toUpperCase() + t.slice(1));
  const matching = async (q: string) =>
    galleryMatches(
      await searchDesigns(
        galleryThemes(designs).map((t) => t.choice),
        q,
        labels
      )
    );

  it('keeps the featured designs first, then puts the higher rated themes before the unrated, each in the index order on a tie', () => {
    const plain = sortDesigns(designs, 'hot', discovery);
    const sorted = sortDesigns(designs, 'hot', rated(ratings));
    expect(keys(sorted.slice(0, 6))).toEqual(keys(plain.slice(0, 6)));
    // 8.92 before 8.91; Lumen and Juniper rated alike keep the index's order; 0 is a rating; then the unrated in the
    // index's order, and Foundation, which the catalogue doesn't list, last: every design still there.
    expect(byTheme(sorted.slice(6))).toEqual(['tidal', 'lumen', 'juniper', 'quill', 'harbor', 'meadow', 'atlas', 'cinder', 'foundation']);
    expect(sorted).toHaveLength(designs.length);
    // A theme's kits keep their own order.
    expect(keys(sorted.filter((d) => d.theme.id === 'lumen'))).toEqual(keys(designs.filter((d) => d.theme.id === 'lumen')));
  });

  it('ranks an installed release of a theme the catalogue can’t offer by the index, unless the catalogue withdrew it', () => {
    // Foundation installed; the index lists it first and rates it highest, with no release this app can use.
    const pack = { ...getTheme('foundation'), source: 'user' as const, digest: 'f'.repeat(64) };
    const own = galleryDesigns(designThemes([{ kind: 'installed', theme: pack }]));
    const all = [...designs.filter((d) => d.theme.id !== 'foundation'), ...own];
    const ranked = [{ id: 'foundation', rating: 9.9 }, ...view.themes.map((t) => ({ id: t.id }))];
    const kept = sortDesigns(all, 'hot', designDiscovery({ ...view, ranked }));
    expect(kept[6].theme.id).toBe('foundation');
    const revoked = [{ theme: 'foundation', version: pack.version, digest: pack.digest, reason: 'It broke forms.' }];
    const withdrawn = sortDesigns(all, 'hot', designDiscovery({ ...view, ranked, revoked }));
    expect(keys(withdrawn.slice(-own.length))).toEqual(keys(own));
  });

  it('leaves Name and Newest as they were', () => {
    for (const sort of ['name', 'newest'] as const)
      expect(keys(sortDesigns(designs, sort, rated(ratings))), sort).toEqual(keys(sortDesigns(designs, sort, discovery)));
  });

  it('follows a catalogue that changes only its ratings', () => {
    const first = byTheme(sortDesigns(designs, 'hot', rated({ tidal: 8.92, lumen: 8.91 })).slice(6));
    const then = byTheme(sortDesigns(designs, 'hot', rated({ tidal: 8.91, lumen: 8.92 })).slice(6));
    expect(first.slice(0, 2)).toEqual(['tidal', 'lumen']);
    expect(then.slice(0, 2)).toEqual(['lumen', 'tidal']);
  });

  it('lets the ratings, not the featured order, settle a search among designs that match as well as each other', async () => {
    // Every publication kit is found by its kind of site alike; Quill's Magazine is featured, Tidal rated.
    const matches = await matching('publication');
    const found = filterGallery(designs, { matches });
    const d = rated({ tidal: 9 });
    expect(keys(rankGallery(sortDesigns(found, 'hot', d, { search: true }), matches))[0]).toBe('tidal/travel-blog');
    // Browsing, the featured design leads.
    expect(keys(sortDesigns(found, 'hot', d))[0]).toBe('quill/magazine');
  });

  it('ranks a search by how well each design matches, the higher rated first only among equal matches', async () => {
    // As the gallery's Hot order searches (design-gallery-sort.ts): sorted as a search, then ranked.
    const search = async (query: string, d: ReturnType<typeof rated>) => {
      const matches = await matching(query);
      return keys(rankGallery(sortDesigns(filterGallery(designs, { matches }), 'hot', d, { search: true }), matches));
    };
    // Named for it: Cinder's Workshop and Lumen's Bookshop. Lumen rated above Cinder leads; Harbor, rated highest, has
    // only a Bakery for shops, which a kind of site finds and its name doesn't, so it never passes either.
    const found = await search('shop', rated({ harbor: 9.9, lumen: 8.91, cinder: 2 }));
    expect(found.slice(0, 2)).toEqual(['lumen/bookshop', 'cinder/workshop']);
    expect(found.indexOf('harbor/bakery')).toBeGreaterThan(1);
    // Unrated, the index's order settles it: Cinder first.
    expect((await search('shop', discovery)).slice(0, 2)).toEqual(['cinder/workshop', 'lumen/bookshop']);
  });
});

describe('the Hot and Top picks orders of the Themes view (#5675)', () => {
  const { view, designs, discovery } = catalogue();
  const now = NOW.getTime();
  /** The catalogue as signed (Meadow launched 6 days before NOW, Harbor 400), its themes rated as `ratings` says. */
  const rated = (ratings: Record<string, number>) =>
    designDiscovery({ ...view, themes: view.themes.map((t) => (t.id in ratings ? { ...t, rating: ratings[t.id] } : t)) });
  const featuredCount = 6;
  const byTheme = (list: readonly Design[]) => [...new Set(list.map((d) => d.theme.id))];

  it('lifts a theme launched days ago over a better rated established one, after the featured designs, until it fades', () => {
    const d = rated({ harbor: 9, meadow: 8.75 });
    const hot = sortDesigns(designs, 'hot', d, { now });
    expect(keys(hot.slice(0, featuredCount))).toEqual(keys(sortDesigns(designs, 'hot', discovery, { now }).slice(0, featuredCount)));
    expect(byTheme(hot.slice(featuredCount)).slice(0, 2)).toEqual(['meadow', 'harbor']);
    // Meadow's kits keep their own order, its featured Wedding already placed.
    const meadow = designs.filter((x) => x.theme.id === 'meadow' && x.kit.id !== 'wedding');
    expect(keys(hot.slice(featuredCount).filter((x) => x.theme.id === 'meadow'))).toEqual(keys(meadow));
    // Weeks later, the same catalogue is back in rating order.
    expect(byTheme(sortDesigns(designs, 'hot', d, { now: now + 30 * DAY }).slice(featuredCount)).slice(0, 2)).toEqual(['harbor', 'meadow']);
  });

  it('orders Top picks by rating alone, with no featured designs leading and no lift for a new theme', () => {
    const d = rated({ harbor: 9, meadow: 8.75, quill: 0 });
    const top = sortDesigns(designs, 'top', d, { now });
    expect(byTheme(top)).toEqual(['harbor', 'meadow', 'quill', 'atlas', 'cinder', 'lumen', 'juniper', 'tidal', 'foundation']);
    // A theme's kits keep their own order, its featured one among them.
    expect(keys(top.filter((x) => x.theme.id === 'harbor'))).toEqual(keys(designs.filter((x) => x.theme.id === 'harbor')));
    expect(top).toHaveLength(designs.length);
  });

  it('offers Top picks only while some theme has a rating, a withdrawn installed release’s aside', () => {
    expect(hasDesignRatings(designs, discovery)).toBe(false);
    expect(hasDesignRatings(designs, rated({ quill: 0 }))).toBe(true);
    expect(
      hasDesignRatings(
        designs.filter((x) => x.theme.id !== 'quill'),
        rated({ quill: 0 })
      )
    ).toBe(false);
    // Foundation installed, rated by the index; withdrawn, its release takes no rating, so it offers no Top picks.
    const pack = { ...getTheme('foundation'), source: 'user' as const, digest: 'f'.repeat(64) };
    const own = galleryDesigns(designThemes([{ kind: 'installed', theme: pack }]));
    const all = [...designs.filter((x) => x.theme.id !== 'foundation'), ...own];
    const ranked = [{ id: 'foundation', rating: 9.9 }, ...view.themes.map((t) => ({ id: t.id }))];
    const revoked = [{ theme: 'foundation', version: pack.version, digest: pack.digest, reason: 'It broke forms.' }];
    expect(hasDesignRatings(all, designDiscovery({ ...view, ranked }))).toBe(true);
    expect(hasDesignRatings(all, designDiscovery({ ...view, ranked, revoked }))).toBe(false);
    // Nor does Top picks lead with it while some other theme is rated.
    const quillRated = ranked.map((t) => (t.id === 'quill' ? { ...t, rating: 1 } : t));
    const top = sortDesigns(all, 'top', designDiscovery({ ...view, ranked: quillRated, revoked }), { now });
    expect(top[0].theme.id).toBe('quill');
    expect(keys(top.slice(-own.length))).toEqual(keys(own));
  });

  it('ranks a Top picks search by how well each design matches, the higher rated first only among equal matches', async () => {
    // As the gallery searches in Top picks (design-gallery-sort.ts): sorted as a search, then ranked.
    const labels = SITE_TYPES.map((t) => t.charAt(0).toUpperCase() + t.slice(1));
    const matches = galleryMatches(
      await searchDesigns(
        galleryThemes(designs).map((t) => t.choice),
        'shop',
        labels
      )
    );
    const search = (d: ReturnType<typeof rated>) =>
      keys(rankGallery(sortDesigns(filterGallery(designs, { matches }), 'top', d, { search: true, now }), matches));
    // Named for it, Cinder's Workshop and then Lumen's Bookshop, by rating; Harbor's Bakery, rated highest but found
    // only by its kind of site, after both.
    const found = search(rated({ harbor: 9.9, cinder: 8.91, lumen: 2 }));
    expect(found.slice(0, 2)).toEqual(['cinder/workshop', 'lumen/bookshop']);
    expect(found.indexOf('harbor/bakery')).toBeGreaterThan(1);
    expect(search(rated({ lumen: 9 })).slice(0, 2)).toEqual(['lumen/bookshop', 'cinder/workshop']);
  });
});

describe('the designs marked New (#5149)', () => {
  const { designs, discovery } = catalogue();
  const now = NOW.getTime();
  const recent = designs.filter((d) => {
    const at = designDebut(d, discovery);
    return at !== undefined && now - at < NEW_DESIGN_DAYS * DAY;
  });

  it('marks only the recent arrivals on a first run, never the whole catalogue', () => {
    const fresh = newDesignKeys(designs, discovery, null, now);
    expect([...fresh].sort()).toEqual(recent.map((d) => d.key).sort());
    expect(fresh.size).toBeGreaterThan(0);
    expect(fresh.size).toBeLessThan(designs.length / 2);
    // Meadow's kits appeared six days ago; Lumen's theme thirty: one is new, the other isn't.
    expect(fresh.has(designKey('meadow', 'florist'))).toBe(true);
    expect(fresh.has(designKey('lumen', 'boutique'))).toBe(false);
    // A clock up to a day behind the catalogue's still finds it new; a date further ahead is no arrival.
    const lumen = designKey('lumen', 'boutique');
    expect(newDesignKeys(designs, discovery, null, now - 30 * DAY).has(lumen)).toBe(true);
    expect(newDesignKeys(designs, discovery, null, now - 31 * DAY + 1).has(lumen)).toBe(true);
    expect(newDesignKeys(designs, discovery, null, now - 31 * DAY).has(lumen)).toBe(false);
  });

  it('holds the recent window at the boundary', () => {
    const studio = designs.find((d) => d.key === designKey('harbor', 'studio'))!;
    const at = designDebut(studio, discovery)!;
    expect(NEW_DESIGN_DAYS).toBe(14);
    expect(newDesignKeys([studio], discovery, null, at + NEW_DESIGN_DAYS * DAY - 1).size).toBe(1);
    expect(newDesignKeys([studio], discovery, null, at + NEW_DESIGN_DAYS * DAY).size).toBe(0);
  });

  it('marks what appeared since the last visit, dated or not, and never a theme the catalogue doesn’t list', () => {
    const seen = new Set(designs.map((d) => d.key));
    seen.delete(designKey('juniper', 'dentist'));
    seen.delete(designKey('lumen', 'gadget'));
    for (const d of designs) if (d.theme.id === 'foundation') seen.delete(d.key);
    const fresh = newDesignKeys(designs, discovery, seen, now);
    expect(fresh.has(designKey('juniper', 'dentist'))).toBe(true);
    expect(fresh.has(designKey('lumen', 'gadget'))).toBe(true);
    // Seen, and still recent: New all the same, for its first days.
    expect(fresh.has(designKey('meadow', 'florist'))).toBe(true);
    // Seen, and long since: not New.
    expect(fresh.has(designKey('lumen', 'boutique'))).toBe(false);
    // Installed from a file, or shipped: the person's own.
    expect(designs.filter((d) => d.theme.id === 'foundation').some((d) => fresh.has(d.key))).toBe(false);
  });

  it('says there are unseen designs until the Themes view has shown every New one', () => {
    expect(hasUnseenDesigns(designs, discovery, null, now)).toBe(true);
    const shown = new Set(listedDesignKeys(designs, discovery));
    expect(shown.has(designKey('foundation', designs[0].kit.id))).toBe(false);
    expect(hasUnseenDesigns(designs, discovery, shown, now)).toBe(false);
    // A search hid one recent arrival: still unseen.
    const hidden = new Set(shown);
    hidden.delete(designKey('harbor', 'studio'));
    expect(hasUnseenDesigns(designs, discovery, hidden, now)).toBe(true);
    // Nothing recent, nothing unseen: nothing to say.
    expect(hasUnseenDesigns(designs, discovery, null, now + 365 * DAY)).toBe(false);
  });
});

describe('the designs the Themes view has shown (#5149)', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k)
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is null until the view has shown a design of the catalogue’s, and keeps each one once shown', () => {
    expect(seenDesigns()).toBeNull();
    const heard = vi.fn();
    const off = subscribeSeenDesigns(heard);
    // An offline first visit shows nothing of the catalogue's: nothing is written, and the next visit is still a first.
    markDesignsSeen([]);
    expect(seenDesigns()).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    markDesignsSeen(['a\nb', 'c\nd']);
    const first = seenDesigns();
    expect([...first!]).toEqual(['a\nb', 'c\nd']);
    expect(heard).toHaveBeenCalledTimes(1);
    // The same set until it changes, and nothing said when nothing new is added.
    expect(seenDesigns()).toBe(first);
    markDesignsSeen(['a\nb']);
    expect(heard).toHaveBeenCalledTimes(1);
    markDesignsSeen(['e\nf']);
    expect([...seenDesigns()!]).toEqual(['a\nb', 'c\nd', 'e\nf']);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    markDesignsSeen(['g\nh']);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('reads a damaged record as never opened', () => {
    store.set('siteorigin.designsSeen', '{nope');
    expect(seenDesigns()).toBeNull();
    store.set('siteorigin.designsSeen', '{}');
    expect(seenDesigns()).toBeNull();
    store.set('siteorigin.designsSeen', JSON.stringify(['x\ny', 3]));
    expect([...seenDesigns()!]).toEqual(['x\ny']);
  });
});
