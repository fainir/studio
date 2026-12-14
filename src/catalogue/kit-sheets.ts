/**
 * A site kit as New project draws it (#3758): its first pages, each as the sections it places in order, each section
 * pictured by its component's thumbnail in the first variant option the kit sets on it. The pack build draws these
 * same sections again in each of the theme's style variations (scripts/packs/previews.ts), so a kit chosen with a
 * variation shows that variation's colours and type in its sections as well as in the page around them (#4053). A
 * section built from basic elements has no thumbnail: it is a sketch of what it holds (#5895).
 */
import type { ComponentPreviews, ThemePack } from './pack';
import type { KitPage, PackNode, PackTree, SiteKit } from './content';

/** A dictionary's own entry: a style or option named like an Object property (`constructor`) is never one. */
export const own = <T>(dict: Record<string, T> | undefined, key: string): T | undefined =>
  dict && Object.hasOwn(dict, key) ? dict[key] : undefined;

/** How many of a kit's pages New project draws: Home and the two after it. */
export const KIT_SHEET_PAGES = 3;

/** A section a sheet shows: a component, and the one variant option it is pictured in (none: its defaults). */
export interface SheetSection {
  componentId: string;
  axis?: string;
  option?: string;
}

/** A thing a sketched section holds: a heading's own words where they are written in the theme, and shapes for the rest. */
export type SketchMark =
  { kind: 'heading'; text?: string } | { kind: 'text' | 'picture' | 'button' | 'component' } | { kind: 'cards'; picture: boolean };

/** A section built from basic elements, as what it holds in order. */
export interface SheetSketch {
  marks: SketchMark[];
}

export type SheetPart = SheetSection | SheetSketch;

export const isSketch = (part: SheetPart): part is SheetSketch => 'marks' in part;

export interface SheetPage {
  name: string;
  sections: SheetPart[];
}

/** The most one sketched section shows: more than fits its part of a card. */
const SKETCH_MARKS = 8;

/**
 * What the section at `rootId` holds, in document order, as far as a sketch shows it. The loader has checked that the
 * tree places each node once, but not what each node holds, which is read here as loosely as it is written.
 */
function sketchOf(tree: PackTree, rootId: string): SheetSketch {
  const marks: SketchMark[] = [];
  const children = (n: PackNode): PackNode[] =>
    ((n.kind === 'element' || n.kind === 'repeat') && Array.isArray(n.children) ? n.children : []).flatMap(
      (id) => own(tree.nodes, id) ?? []
    );
  const hidden = (n: PackNode) => n.styles?.base?.hidden === true;
  const pictured = (n: PackNode): boolean => !hidden(n) && (n.kind === 'image' || children(n).some(pictured));
  const walkAll = (nodes: PackNode[]): void => {
    const shown = new Set(nodes.flatMap((n) => (n.when && !hidden(n) ? JSON.stringify(n.when) : [])));
    for (const n of nodes) {
      if (marks.length >= SKETCH_MARKS) return;
      // Of two that take each other's place (a drawing, or the photo where there is none), one is shown.
      if (!n.unless || !shown.has(JSON.stringify(n.unless))) walk(n);
    }
  };
  const walk = (n: PackNode): void => {
    if (hidden(n)) return;
    if (n.kind === 'text') {
      if (typeof n.tag === 'string' && /^h[1-6]$/.test(n.tag)) {
        const text = typeof n.text === 'string' ? n.text.trim() : '';
        marks.push(text ? { kind: 'heading', text } : { kind: 'heading' });
      }
      // A run of paragraphs is one block of lines.
      else if (marks.at(-1)?.kind !== 'text') marks.push({ kind: 'text' });
    } else if (n.kind === 'image') marks.push({ kind: 'picture' });
    else if (n.kind === 'link') marks.push({ kind: 'button' });
    else if (n.kind === 'instance') marks.push({ kind: 'component' });
    else if (n.kind === 'repeat') {
      // A list that shows one thing (the newest post) is that thing; any other is a row of cards.
      const list = n.list as { $query?: { limit?: unknown } } | undefined;
      if (list?.$query?.limit === 1) walkAll(children(n));
      else if (children(n).length) marks.push({ kind: 'cards', picture: children(n).some(pictured) });
    } else walkAll(children(n));
  };
  const root = own(tree.nodes, rootId);
  if (root) walk(root);
  return { marks };
}

/**
 * The sections a tree places at its top, as a sheet pictures them: the shared header and footer are drawn apart, and
 * have no thumbnails, as no component of the shell does. A
 * section that draws nothing (a spacer) is left out, but a page of nothing else is one section with no marks: only a
 * page with nothing placed on it has no sections (#5895).
 */
export function sheetSections(pack: Pick<ThemePack, 'components'>, tree: PackTree | undefined): SheetPart[] {
  const parts = (tree?.rootIds ?? []).flatMap((id): SheetPart[] => {
    const n = tree!.nodes[id];
    if (!n || (n.kind === 'instance' && !n.componentId)) return [];
    if (n.kind !== 'instance') return [sketchOf(tree!, id)];
    const def = pack.components.find((c) => c.componentId === n.componentId);
    if (def ? def.category === 'shell' : n.componentId.startsWith('shell.')) return [];
    const [axis, option] = Object.entries(n.variants ?? {})[0] ?? [];
    // An option the component has as its default is pictured by the default thumbnail, which is the only one drawn of
    // it; an option bound to a property is known only once placed, so the defaults stand in for it.
    const plain = !axis || typeof option !== 'string' || !option || def?.variantAxes?.[axis]?.default === option;
    return [plain ? { componentId: n.componentId } : { componentId: n.componentId, axis, option }];
  });
  const drawn = parts.filter((p) => !isSketch(p) || p.marks.length);
  return drawn.length ? drawn : parts.slice(0, 1);
}

/** A kit's pages as New project draws them: Home, wherever the kit lists it, then the others in order. */
export function kitSheetPages(pack: Pick<ThemePack, 'components' | 'pageLayouts'>, kit: SiteKit): SheetPage[] {
  const isHome = (p: KitPage) => Number(p.route === '/');
  const pages = [...kit.pages].sort((a, b) => isHome(b) - isHome(a));
  return pages.slice(0, KIT_SHEET_PAGES).map((p) => ({
    name: p.title,
    sections: sheetSections(pack, p.layout ? pack.pageLayouts?.find((l) => l.id === p.layout)?.tree : p.tree)
  }));
}

/**
 * Every section any of the theme's kits shows by a thumbnail, once each: the thumbnails drawn again in each style
 * variation. A sketched section needs none.
 */
export function kitSheetCases(pack: Pick<ThemePack, 'components' | 'pageLayouts' | 'siteKits'>): SheetSection[] {
  const seen = new Map<string, SheetSection>();
  for (const kit of pack.siteKits ?? [])
    for (const page of kitSheetPages(pack, kit))
      for (const s of page.sections) if (!isSketch(s)) seen.set(`${s.componentId}\n${s.axis ?? ''}\n${s.option ?? ''}`, s);
  return [...seen.values()];
}

/**
 * The thumbnail a sheet shows of `section` in `variation`: the one drawn in that variation's colours when the theme
 * has it, else the theme's own of the same option, else the section's defaults (in the variation's colours first).
 */
export function sheetPreviewFile(
  previews: ComponentPreviews | undefined,
  section: Pick<SheetSection, 'axis' | 'option'>,
  variation?: string
): string | undefined {
  const styled = variation ? own(previews?.variations, variation) : undefined;
  const option = (p: { variants?: ComponentPreviews['variants'] } | undefined) =>
    section.axis && section.option ? own(own(p?.variants, section.axis), section.option) : undefined;
  return (section.axis ? option(styled) || option(previews) : undefined) || styled?.default || previews?.default || undefined;
}
