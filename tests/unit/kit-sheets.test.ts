// New project's sheets of a site kit (catalogue/kit-sheets.ts): which sections each page shows, the looks the pack build
// draws again in every style variation, and which thumbnail a sheet shows in the style chosen (#4053).
import { describe, expect, it } from 'vitest';
import type { ComponentPreviews } from '@catalogue/pack';
import type { PackTree, SiteKit } from '@catalogue/content';
import { getTheme } from '@catalogue/index';
import {
  isSketch,
  KIT_SHEET_PAGES,
  kitSheetCases,
  kitSheetPages,
  sheetPreviewFile,
  sheetSections,
  type SheetPart
} from '@catalogue/kit-sheets';
import { missingPreviews } from '../../scripts/packs/locked-releases';

const foundation = () => getTheme('foundation');
const key = (c: SheetPart) => (isSketch(c) ? 'sketch' : [c.componentId, c.axis, c.option].filter(Boolean).join(' '));

describe('a kit’s sheets', () => {
  it('show its first pages, each by the sections it places in order, the shared header and footer left out', () => {
    const pack = foundation();
    const kit = pack.siteKits![0];
    const pages = kitSheetPages(pack, kit);
    expect(pages.map((p) => p.name)).toEqual(kit.pages.slice(0, KIT_SHEET_PAGES).map((p) => p.title));
    for (const p of pages) {
      expect(p.sections.length, p.name).toBeGreaterThan(0);
      for (const s of p.sections) expect(key(s)).not.toMatch(/^(shell\.|sketch)/);
    }
  });

  it('picture a section by the first option it sets, on that option’s own axis, and by its defaults for a default option', () => {
    const pack = foundation();
    const media = pack.components.find((c) => c.componentId === 'content.media')!;
    const layout = media.variantAxes!.layout;
    const other = Object.keys(layout.options).find((o) => o !== layout.default)!;
    const tree: PackTree = {
      rootIds: ['a', 'b', 'e', 'f', 'c', 'd'],
      nodes: {
        a: { id: 'a', kind: 'instance', componentId: 'content.media', props: {}, variants: { layout: layout.default } },
        b: { id: 'b', kind: 'instance', componentId: 'content.media', props: {}, variants: { layout: other, tone: 'muted' } },
        // The first option set is the one pictured, even when it is the default and a later one is not.
        e: { id: 'e', kind: 'instance', componentId: 'content.media', props: {}, variants: { layout: layout.default, tone: 'muted' } },
        // An option bound to a property is known only once placed.
        f: { id: 'f', kind: 'instance', componentId: 'content.media', props: {}, variants: { layout: { $prop: 'side' } } },
        c: { id: 'c', kind: 'instance', componentId: 'shell.header', props: {} },
        d: { id: 'd', kind: 'text', text: 'Loose text' }
      }
    } as unknown as PackTree;
    expect(sheetSections(pack, tree)).toEqual([
      { componentId: 'content.media' },
      { componentId: 'content.media', axis: 'layout', option: other },
      { componentId: 'content.media' },
      { componentId: 'content.media' },
      { marks: [{ kind: 'text' }] }
    ]);
  });

  it('sketch a section built from basic elements as what it holds, in its place among the rest (#5895)', () => {
    const tree = {
      rootIds: ['story', 'banner', 'spacer', 'gone'],
      nodes: {
        story: {
          id: 'story',
          kind: 'element',
          tag: 'section',
          children: ['h', 'p', 'p2', 'newest', 'older', 'more', 'signup', 'hidden', 'lone']
        },
        h: { id: 'h', kind: 'text', tag: 'h1', text: 'Notes from {siteName}' },
        p: { id: 'p', kind: 'text', tag: 'p', text: 'One' },
        p2: { id: 'p2', kind: 'text', tag: 'p', text: 'Two' },
        // The newest post alone is that post; a longer list is a row of cards.
        newest: { id: 'newest', kind: 'repeat', list: { $query: { collectionId: '@collection:journal', limit: 1 } }, children: ['post'] },
        post: { id: 'post', kind: 'element', tag: 'article', children: ['drawing', 'picture', 'title'] },
        drawing: { id: 'drawing', kind: 'image', image: { $item: 'field.drawing' }, when: { $item: 'field.drawing' } },
        picture: { id: 'picture', kind: 'image', image: { $item: 'featuredImage' }, unless: { $item: 'field.drawing' } },
        title: { id: 'title', kind: 'text', tag: 'h2', text: { $item: 'title' } },
        older: { id: 'older', kind: 'repeat', list: { $query: { collectionId: '@collection:journal', limit: 3 } }, children: ['card'] },
        card: { id: 'card', kind: 'element', tag: 'article', children: ['thumb'] },
        thumb: { id: 'thumb', kind: 'image', image: { $item: 'featuredImage' } },
        more: { id: 'more', kind: 'link', link: { type: 'none' }, label: 'All notes', appearance: 'primary' },
        signup: { id: 'signup', kind: 'instance', componentId: 'block.signup', props: {} },
        hidden: { id: 'hidden', kind: 'text', tag: 'h2', text: 'Hidden', styles: { base: { hidden: true } } },
        // Shown where something is missing that nothing here shows otherwise: drawn. And a list left without its source.
        lone: { id: 'lone', kind: 'element', tag: 'div', unless: { $item: 'x' }, children: ['odd', 'shot', 'ninth'] },
        odd: { id: 'odd', kind: 'repeat' },
        shot: { id: 'shot', kind: 'image' },
        // One more than a sketch shows.
        ninth: { id: 'ninth', kind: 'link' },
        banner: { id: 'banner', kind: 'instance', componentId: 'cta.banner', props: {} },
        spacer: { id: 'spacer', kind: 'element', tag: 'div', children: [] }
      }
    } as unknown as PackTree;
    const pack = foundation();
    expect(sheetSections(pack, tree)).toEqual([
      {
        marks: [
          { kind: 'heading', text: 'Notes from {siteName}' },
          { kind: 'text' },
          { kind: 'picture' },
          { kind: 'heading' },
          { kind: 'cards', picture: true },
          { kind: 'button' },
          { kind: 'component' },
          { kind: 'picture' }
        ]
      },
      { componentId: 'cta.banner' }
    ]);
    // A page of nothing a sketch can show still has something on it.
    expect(sheetSections(pack, { rootIds: ['spacer'], nodes: { spacer: tree.nodes.spacer } })).toEqual([{ marks: [] }]);
    expect(sheetSections(pack, { rootIds: [], nodes: {} })).toEqual([]);
    // A sketch asks no thumbnail of the release, nor does a component inside it.
    const kit = { ...pack.siteKits![0], pages: [{ key: 'home', title: 'Home', tree }] } as unknown as SiteKit;
    expect(kitSheetCases({ ...pack, siteKits: [kit] })).toEqual([{ componentId: 'cta.banner' }]);
  });

  it('show one of two parts that take each other’s place, the one that shows', () => {
    const pack = foundation();
    const x = { $item: 'photo' };
    const marks = (nodes: Record<string, object>) => {
      const children = Object.keys(nodes);
      const all = Object.fromEntries(Object.entries(nodes).map(([id, n]) => [id, { id, ...n }]));
      return sheetSections(pack, {
        rootIds: ['root'],
        nodes: { root: { id: 'root', kind: 'element', tag: 'section', children }, ...all }
      } as unknown as PackTree);
    };
    const photo = { kind: 'image', when: x };
    const words = { kind: 'text', tag: 'h2', text: 'Words', unless: x };
    expect(marks({ photo, words })).toEqual([{ marks: [{ kind: 'picture' }] }]);
    expect(marks({ photo: { ...photo, when: { $item: 'other' } }, words })).toEqual([
      { marks: [{ kind: 'picture' }, { kind: 'heading', text: 'Words' }] }
    ]);
    expect(marks({ photo: { ...photo, styles: { base: { hidden: true } } }, words })).toEqual([
      { marks: [{ kind: 'heading', text: 'Words' }] }
    ]);
    // What a node holds is as loose as the theme wrote it.
    expect(marks({ odd: { kind: 'text', tag: { toString: 1 } }, cut: { kind: 'element' } })).toEqual([{ marks: [{ kind: 'text' }] }]);
  });

  it('start with Home wherever the kit lists it, then the pages in order', () => {
    const pack = foundation();
    const kit = pack.siteKits!.find((k) => k.pages.length > KIT_SHEET_PAGES)!;
    const [home, ...rest] = kit.pages;
    const pages = kitSheetPages(pack, { ...kit, pages: [...rest, home] });
    expect(home.route).toBe('/');
    expect(pages.map((p) => p.name)).toEqual([home, ...rest].slice(0, KIT_SHEET_PAGES).map((p) => p.title));
  });

  it('are drawn once per look in each style variation, and a release missing one is missing a thumbnail', () => {
    const pack = foundation();
    const cases = kitSheetCases(pack);
    const keys = cases.map(key);
    expect(new Set(keys).size).toBe(keys.length);
    // Every look every kit's sheets show is among them.
    for (const kit of pack.siteKits!) for (const p of kitSheetPages(pack, kit)) for (const s of p.sections) expect(keys).toContain(key(s));
    expect(keys).toContain('cta.banner tone inverse');
    // The committed release carries every one of them in every style, and leaving one out is caught.
    expect(missingPreviews(pack)).toEqual([]);
    const variations = pack.styleVariations!.map((v) => v.id);
    expect(variations.length).toBeGreaterThan(0);
    // Each style's in turn, so a check of any one style alone would pass the others by.
    for (const v of variations) {
      const banner = structuredClone(pack.previews!['cta.banner']);
      delete banner.variations![v].variants;
      expect(missingPreviews({ ...pack, previews: { ...pack.previews, 'cta.banner': banner } })).toEqual([
        `cta.banner tone=inverse in ${v}`
      ]);
    }
  });
});

describe('the thumbnail a sheet shows in a style', () => {
  const previews: ComponentPreviews = {
    default: 'previews/cta.banner.webp',
    variants: { tone: { inverse: 'previews/cta.banner--tone-inverse.webp' }, size: { inverse: 'previews/cta.banner--size-inverse.webp' } },
    variations: {
      night: { default: 'previews/night_cta.banner.webp', variants: { tone: { inverse: 'previews/night_cta.banner--tone-inverse.webp' } } },
      bare: { variants: { size: { inverse: 'previews/bare_cta.banner--size-inverse.webp' } } }
    }
  };

  it('is the one drawn in that style, on the section’s own axis', () => {
    expect(sheetPreviewFile(previews, {}, 'night')).toBe('previews/night_cta.banner.webp');
    expect(sheetPreviewFile(previews, { axis: 'tone', option: 'inverse' }, 'night')).toBe('previews/night_cta.banner--tone-inverse.webp');
    expect(sheetPreviewFile(previews, { axis: 'size', option: 'inverse' }, 'bare')).toBe('previews/bare_cta.banner--size-inverse.webp');
  });

  it('is the theme’s own without a style, or where the style has none of that look', () => {
    expect(sheetPreviewFile(previews, {})).toBe('previews/cta.banner.webp');
    expect(sheetPreviewFile(previews, { axis: 'size', option: 'inverse' })).toBe('previews/cta.banner--size-inverse.webp');
    // An option of one axis never stands in for the same name on another.
    expect(sheetPreviewFile(previews, { axis: 'size', option: 'inverse' }, 'night')).toBe('previews/cta.banner--size-inverse.webp');
    expect(sheetPreviewFile(previews, {}, 'bare')).toBe('previews/cta.banner.webp');
    expect(sheetPreviewFile(previews, { axis: 'tone', option: 'muted' }, 'night')).toBe('previews/night_cta.banner.webp');
    expect(sheetPreviewFile(previews, {}, 'ghost')).toBe('previews/cta.banner.webp');
    expect(sheetPreviewFile(previews, { axis: 'tone', option: 'muted' }, 'bare')).toBe('previews/cta.banner.webp');
    // A style or option named like an Object property is looked up as any other.
    expect(sheetPreviewFile(previews, {}, 'constructor')).toBe('previews/cta.banner.webp');
    expect(sheetPreviewFile(previews, { axis: 'tone', option: 'constructor' }, 'night')).toBe('previews/night_cta.banner.webp');
    expect(sheetPreviewFile(undefined, {}, 'night')).toBeUndefined();
  });
});
