/**
 * Which designs Welcome shows (renderer/src/components/welcome-picks.ts): the catalogue's featured designs first, in its
 * curated order (#5566), then a range of kinds of site from as many themes as fit, the higher rated themes first among
 * equals, from the Themes view's Featured order.
 */
import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '@shared/types';
import { PACK_FORMAT } from '@catalogue/pack';
import { catalogueEntries } from '@catalogue/theme-catalogue';
import type { ProjectThemeChoice } from '@catalogue/theme-choices';
import { designKey, designThemes, galleryDesigns, type Design } from '../../src/renderer/src/lib/design-gallery';
import { designRanks, sortByPriority } from '@catalogue/design-priority';
import { designDiscovery, sortDesigns } from '../../src/renderer/src/lib/design-order';
import { acrossThemes, cardKind, leadPages, welcomePicks } from '../../src/renderer/src/components/welcome-picks';
import { galleryCatalogue } from './fixtures/gallery-catalogue';

const NOW = new Date('2026-12-09T12:00:00Z');
const app = { version: '0.1.0', format: PACK_FORMAT, schemaVersion: SCHEMA_VERSION };
const keys = (picked: readonly { design: Design }[]) => picked.map((p) => `${p.design.theme.id}/${p.design.kit.id}`);

/** A design of theme `theme`, kit `kit`, for the kinds of site `types`: all Welcome's choice reads. */
const design = (theme: string, kit: string, types: string[]) =>
  ({ key: designKey(theme, kit), theme: { id: theme }, kit: { id: kit, siteTypes: types } }) as unknown as Design;

describe('the designs Welcome shows', () => {
  it('shows the featured designs first in their curated order, even two of one kind from one theme', () => {
    const list = [
      design('a', 'one', ['business']),
      design('a', 'two', ['business']),
      design('a', 'three', ['portfolio']),
      design('b', 'one', ['hospitality'])
    ];
    const featured = new Set(list.slice(0, 3).map((d) => d.key));
    // Featured: every slot to them, none skipped for variety.
    expect(keys(acrossThemes(list, 3, featured))).toEqual(['a/one', 'a/two', 'a/three']);
    // Not featured: the range of kinds wins, as it always has.
    expect(keys(acrossThemes(list, 3))).toEqual(['a/one', 'b/one', 'a/three']);
    // Fewer featured than slots: the rest for variety, a theme a featured card came from having had its turn.
    expect(keys(acrossThemes(list, 3, new Set([list[1].key])))).toEqual(['a/two', 'b/one', 'a/three']);
    // Each card says the kind it was chosen for.
    expect(acrossThemes(list, 2, featured).map((p) => p.kind)).toEqual(['business', 'business']);
  });

  it('orders the rest by what is left, not by which theme was featured first', () => {
    // A and B each have a featured kit, A's first, and a portfolio kit left; B is rated higher, so its leads the rest.
    const list = [
      design('a', 'f', ['business']),
      design('b', 'f', ['hospitality']),
      design('b', 'p', ['portfolio']),
      design('a', 'p', ['portfolio'])
    ];
    const featured = new Set([list[0].key, list[1].key]);
    expect(keys(acrossThemes(list, 3, featured))).toEqual(['a/f', 'b/f', 'b/p']);
  });

  it('leads the rest with the higher rated themes where variety doesn’t tell them apart', () => {
    const list = [design('low', 'one', ['business']), design('high', 'one', ['business']), design('own', 'one', ['business'])];
    const pick = (ratings: Record<string, number>) => {
      const ranks = designRanks({ themes: Object.entries(ratings).map(([id, rating]) => ({ id, rating })), featured: [] });
      return keys(
        acrossThemes(
          sortByPriority(list, ranks, (d) => ({ theme: d.theme.id, kit: d.kit.id })),
          2
        )
      );
    };
    expect(pick({ low: 8.91, high: 8.92 })).toEqual(['high/one', 'low/one']);
    expect(pick({ low: 8.92, high: 8.91 })).toEqual(['low/one', 'high/one']);
  });

  it('leads with the catalogue’s six featured designs, in its order, whatever its ratings', () => {
    const { index } = galleryCatalogue(NOW);
    const entries = catalogueEntries(index, app, NOW, { packs: [], committed: new Set() });
    const choices: ProjectThemeChoice[] = entries.map((theme) => ({ kind: 'available', theme, release: theme.releases[0] }));
    const designs = galleryDesigns(designThemes(choices));
    const featured = [
      'atlas/conference',
      'harbor/restaurant',
      'quill/magazine',
      'meadow/wedding',
      'cinder/photographer',
      'juniper/architect'
    ];
    for (const ratings of [{}, { tidal: 9, atlas: 0.5 }] as Record<string, number>[]) {
      const discovery = designDiscovery({
        themes: entries.map((t) => (t.id in ratings ? { ...t, rating: ratings[t.id] } : t)),
        featured: index.featured ?? []
      });
      const sorted = sortDesigns(designs, 'hot', discovery);
      const keysOf = new Set(sorted.filter((d) => discovery.featured.has(d.key)).map((d) => d.key));
      expect(keys(acrossThemes(sorted, 8, keysOf)).slice(0, 6)).toEqual(featured);
    }
  });
});

/** A design of theme `theme`, kit `kit`, with pages `pages` (Home first) and desktop covers of `covered`. */
const paged = (theme: string, kit: string, pages: string[], covered = pages) =>
  ({
    key: designKey(theme, kit),
    theme: { id: theme },
    kit: {
      id: kit,
      siteTypes: [],
      pageKeys: pages,
      coversIn: () => pages.map((key) => ({ key, title: key, ...(covered.includes(key) ? { desktop: { src: `${key}.jpg` } } : {}) }))
    }
  }) as unknown as Design;

describe('the page each Welcome card pictures (#5807)', () => {
  it('pictures a design of a theme with several by a page its siblings lack, the rest by Home', () => {
    const list = [
      paged('foundation', 'business', ['home', 'about', 'contact']),
      paged('foundation', 'studio', ['home', 'work', 'process', 'about', 'contact']),
      paged('foundation', 'journal', ['home', 'about', 'contact'])
    ];
    expect([...leadPages(list)]).toEqual([[designKey('foundation', 'studio'), 'work']]);
  });

  it('keeps Home for the first design with no page of its own, and for a theme of one design', () => {
    const list = [
      paged('a', 'shop', ['home', 'products', 'about']),
      paged('a', 'plain', ['home', 'about']),
      paged('a', 'menu', ['home', 'menu', 'about']),
      paged('b', 'only', ['home', 'gallery'])
    ];
    // Plain has no page its siblings lack, so it keeps Home; shop and menu lead with theirs; b's one design keeps Home.
    expect(Object.fromEntries(leadPages(list))).toEqual({
      [designKey('a', 'shop')]: 'products',
      [designKey('a', 'menu')]: 'menu'
    });
  });

  it('finds Home by the kit’s own pages, not by which page has a cover first', () => {
    // Studio's Home has no desktop cover: its Work page is still its own page, not taken for its Home.
    const list = [paged('t', 'business', ['home', 'about']), paged('t', 'studio', ['home', 'work', 'about'], ['work', 'about'])];
    expect(leadPages(list).get(designKey('t', 'studio'))).toBe('work');
  });

  it('only leads with an own page its release drew a desktop cover of', () => {
    const list = [paged('t', 'business', ['home', 'about']), paged('t', 'studio', ['home', 'work', 'about'], ['home', 'about'])];
    expect(leadPages(list).size).toBe(0);
  });
});

describe('the designs Welcome shows in another order (Sort)', () => {
  const list = [
    design('a', 'one', ['business', 'portfolio']),
    design('a', 'two', ['other']),
    design('b', 'one', ['other', 'shop']),
    design('c', 'one', ['publication'])
  ];

  it('keeps the curated range in the Hot order', () => {
    expect(keys(welcomePicks(list, 3, new Set([list[3].key])))).toEqual(keys(acrossThemes(list, 3, new Set([list[3].key]))));
  });

  it('shows the first of another order as they come, whatever the featured designs and themes', () => {
    const ordered = [list[2], list[1], list[0], list[3]];
    expect(keys(welcomePicks(list, 3, new Set([list[3].key]), ordered))).toEqual(['b/one', 'a/two', 'a/one']);
    expect(welcomePicks(list, 0, undefined, ordered)).toEqual([]);
  });

  it('says one kind of site a card is for, the same in any order, and none for Other alone', () => {
    expect(list.map(cardKind)).toEqual(['business', undefined, 'shop', 'publication']);
    const ordered = [list[3], list[2], list[1], list[0]];
    for (const picked of [welcomePicks(list, 4), welcomePicks(list, 4, undefined, ordered)])
      for (const { design: d, kind } of picked) expect(kind).toBe(cardKind(d));
  });
});
