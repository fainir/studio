import { useEffect, useId, useMemo, useRef, type CSSProperties } from 'react';
import { Component, FileText, LayoutTemplate, PanelBottom, PanelTop, Pencil } from 'lucide-react';
import { pagesUsingShell, refLabel, treeFor } from '@shared/model';
import { isVariableStyleKey, partVariables } from '@shared/part-variables';
import { parseRatioPair } from '@shared/ratio';
import type { OwnerRef, ProjectState, TokenDef } from '@shared/types';
import type { StylePropDef } from '@shared/styles';
import { CONTAINER_SCOPES, STYLE_STATES, parseStyleScopeKey } from '@shared/types';
import { SCREEN_SIZES } from '@shared/responsive-scopes';
import { STYLE_PROPS, STYLE_PROP_MAP, followedText } from '@shared/styles';
import { declaredTokens } from '@engine/tokens';
import { packsGeneration } from '@catalogue/index';
import { ownStyleChanges, ownStylesIntro, type OwnStyleEntry, type OwnStyleRule } from '@engine/own-styles';
import { openEditorDestination } from '../lib/open-destination';
import { getState, useStore } from '../store';
import { placesText, styleDesignAt } from './inspector/definition-parts';
import { changeLabel } from '../lib/style-copy';
import { describeStyleValue, styleSwatch } from './StyleControls';
import { Mark } from './CustomTokens';

/** Where a rule applies, when not at every size at rest: "Phone", "All sizes (hover)". */
const whereWords = (r: OwnStyleRule): string | undefined => {
  const at = parseStyleScopeKey(r.key);
  if (!at) return r.key;
  return at.scope === 'base' && !at.state ? undefined : changeLabel(at);
};

/**
 * Open one value where it is set, its control focused at the size (or container width) and state it was set for: a
 * look's in its design, in that look; any other's on its element.
 */
export function openOwnStyle(e: OwnStyleEntry, r: OwnStyleRule) {
  const at = parseStyleScopeKey(r.key);
  if (e.look) {
    const def = e.owner.kind === 'component' ? getState().snapshot?.state.components[e.owner.id] : undefined;
    if (def)
      styleDesignAt(
        def,
        e.nodeId,
        { axis: e.look.axis, variant: e.look.variant },
        { scope: at?.scope ?? 'base', ...(at?.state ? { state: at.state } : {}), prop: r.prop }
      );
    return;
  }
  openEditorDestination({
    kind: 'style',
    owner: e.owner,
    nodeId: e.nodeId,
    ...(e.partId && e.partId !== 'root' ? { partId: e.partId } : {}),
    ...(e.itemId !== undefined ? { itemId: e.itemId } : {}),
    prop: r.prop,
    scope: at?.scope ?? 'base',
    ...(at?.state ? { state: at.state } : {})
  });
}

/** Open the entry where it is, at its first value. */
export const openOwnStyles = (e: OwnStyleEntry) => openOwnStyle(e, e.rules[0]);

const ownerKey = (o: OwnerRef) => `${o.kind}:${o.id}`;
const rowKey = (e: OwnStyleEntry, r: OwnStyleRule) =>
  [ownerKey(e.owner), e.nodeId, e.partId ?? '', e.itemId ?? '', e.look ? `${e.look.axis}=${e.look.variant}` : '', r.key, r.prop].join('|');

/** One value as a row shows it: what it is set for, and the entry and rule it opens. */
interface ValueRow {
  key: string;
  entry: OwnStyleEntry;
  rule: OwnStyleRule;
  /** A look's name, or a size and state, when the row is one of several for its property. */
  qualifier?: string;
  /** A look's axis ("Photo shape"), or undefined for a size: the rows under a property are grouped by it. */
  axis?: string;
}

/** One property of an element, its value at every size at rest first, then its other sizes' and its looks'. */
interface PropRows {
  prop: string;
  main?: ValueRow;
  more: ValueRow[];
}

/** One element, part or item in a place, with each property it keeps a value of. */
interface Block {
  key: string;
  title: string;
  nodeId: string;
  partId?: string;
  itemId?: string;
  props: PropRows[];
}

interface Place {
  key: string;
  owner: OwnerRef;
  label: string;
  /** What kind of place it is, in words: "Page", "Shared design on Home and Work". */
  kind: string;
  /** False for a shared header or footer no page shows and no collection page can open: its values open nowhere. */
  reachable: boolean;
  blocks: Block[];
}

const PLACE_ICONS = { page: FileText, component: Component, archive: LayoutTemplate, template: LayoutTemplate } as const;
function PlaceIcon({ owner }: { owner: OwnerRef }) {
  const Icon =
    owner.kind === 'shell'
      ? owner.id === 'footer'
        ? PanelBottom
        : PanelTop
      : (PLACE_ICONS[owner.kind as keyof typeof PLACE_ICONS] ?? FileText);
  return <Icon size={14} aria-hidden="true" className="ss-own-place-icon" />;
}

/** What kind of place it is, and for a shared one how far it reaches: the words the Inspector uses for the same. */
function placeKind(state: ProjectState, owner: OwnerRef): string {
  if (owner.kind === 'page') return 'Page';
  const collection = owner.kind === 'template' || owner.kind === 'archive' ? state.collections?.[owner.id]?.settings.name : undefined;
  if (owner.kind === 'template') return `Layout of every ${collection ?? 'collection'} entry`;
  if (owner.kind === 'archive') return `Index page of ${collection ?? 'the collection'}`;
  if (owner.kind === 'shell') {
    // Each page shows the shared header and footer or hides them.
    const shown = pagesUsingShell(state, owner.id);
    const pages = state.site.pageOrder.filter((id) => Object.hasOwn(state.pages, id)).length;
    if (shown === 0)
      return shellReachable(state, owner)
        ? 'Shared, hidden on every page'
        : 'Shared, but hidden on every page. Show it on a page to edit it.';
    return shown === pages ? 'Shared on every page' : `Shared on ${shown === 1 ? '1 page' : `${shown} pages`}`;
  }
  const def = Object.hasOwn(state.components, owner.id) ? state.components[owner.id] : undefined;
  if (!def) return 'Shared design';
  const places = placesText(state, def);
  return places === 'nowhere yet' ? 'Shared design, not placed yet' : `Shared design on ${places}`;
}

/**
 * What an element is called in the list. A design's own outermost element is the design as a whole, named so since the
 * place above already gives its name; a placement's part follows its placement, and one item of it its name too.
 */
export function blockTitle(state: ProjectState, e: OwnStyleEntry): string {
  if (e.owner.kind === 'component' && !e.partId) {
    const def = Object.hasOwn(state.components, e.owner.id) ? state.components[e.owner.id] : undefined;
    if (def?.tree?.rootIds.includes(e.nodeId)) return 'Whole design';
  }
  // An item named by number in its part's own word ("Card 2" of Card) is named so alone.
  if (e.partLabel && e.itemName?.startsWith(`${e.partLabel} `)) return `${e.label} › ${e.itemName}`;
  if (e.partLabel) return `${e.label} › ${e.partLabel}${e.itemName ? ` (${e.itemName})` : ''}`;
  return e.label;
}

/** Whether a shared header or footer can be opened at all: a page shows it, or a collection's page can (see showElement). */
function shellReachable(state: ProjectState, owner: OwnerRef): boolean {
  return owner.kind !== 'shell' || pagesUsingShell(state, owner.id) > 0 || Object.keys(state.collections ?? {}).length > 0;
}

/**
 * Where a size, container width and state come: the screen sizes in the toolbar's order (All sizes, then the widest
 * first down to Phone), then the container widths, each at rest and then in its states.
 */
const SCOPE_ORDER: readonly string[] = ['base', ...SCREEN_SIZES.toReversed(), ...CONTAINER_SCOPES];
const sizeRank = (r: OwnStyleRule): number => {
  const at = parseStyleScopeKey(r.key);
  return at ? SCOPE_ORDER.indexOf(at.scope) * (STYLE_STATES.length + 1) + (at.state ? STYLE_STATES.indexOf(at.state) + 1 : 0) : 1e6;
};
/** Properties in the order the Style section lists them. */
const PROP_ORDER = new Map(STYLE_PROPS.map((d, i) => [d.id, i]));

/** A property's name: a style's own, or the label a code component's part gives a variable of its own. */
function propLabel(state: ProjectState, b: Block, owner: OwnerRef, prop: string): string {
  const own = STYLE_PROP_MAP[prop]?.label;
  if (own || !isVariableStyleKey(prop)) return own ?? prop;
  const node = treeFor(state, owner)?.nodes[b.nodeId];
  const def =
    node?.kind === 'instance' && Object.hasOwn(state.components, node.definitionId) ? state.components[node.definitionId] : undefined;
  return partVariables(def, b.partId ?? 'root').find(([k]) => k === prop)?.[1].label ?? prop;
}

/** The list as places, each with its elements in order and each element's values by property. */
function placesOf(state: ProjectState, entries: OwnStyleEntry[]): Place[] {
  const places = new Map<string, Place>();
  for (const e of entries) {
    const pk = ownerKey(e.owner);
    let place = places.get(pk);
    if (!place)
      places.set(
        pk,
        (place = {
          key: pk,
          owner: e.owner,
          label: e.ownerLabel,
          kind: placeKind(state, e.owner),
          reachable: shellReachable(state, e.owner),
          blocks: []
        })
      );
    // A placement's own styles and its looks' are one element; each of its parts and items is one of its own.
    const part = e.partId && e.partId !== 'root' ? e.partId : '';
    const bk = `${e.nodeId}|${part}|${e.itemId ?? ''}`;
    let block = place.blocks.find((b) => b.key === bk);
    if (!block) {
      block = {
        key: bk,
        title: blockTitle(state, e),
        nodeId: e.nodeId,
        ...(part ? { partId: part } : {}),
        ...(e.itemId ? { itemId: e.itemId } : {}),
        props: []
      };
      place.blocks.push(block);
    }
    for (const r of e.rules) {
      let p = block.props.find((x) => x.prop === r.prop);
      if (!p) block.props.push((p = { prop: r.prop, more: [] }));
      const where = whereWords(r);
      const row: ValueRow = { key: rowKey(e, r), entry: e, rule: r };
      if (e.look)
        p.more.push({ ...row, qualifier: where ? `${e.look.label} (${where})` : e.look.label, axis: e.look.axisLabel || e.look.axis });
      else if (!where && !p.main) p.main = row;
      else p.more.push({ ...row, qualifier: where ?? 'All sizes' });
    }
  }
  // Each element's properties as its Style lists them; under each, its sizes before its looks, the sizes in the order
  // they are listed everywhere else, and each axis's looks together in the design's own order.
  for (const place of places.values())
    for (const b of place.blocks) {
      b.props.sort((a, c) => (PROP_ORDER.get(a.prop) ?? 1e6) - (PROP_ORDER.get(c.prop) ?? 1e6));
      for (const p of b.props) {
        const axes = [...new Set(p.more.flatMap((r) => (r.axis ? [r.axis] : [])))];
        // A look is its option on its axis: two axes may each have a "compact".
        const lookId = (r: ValueRow) => (r.entry.look ? `${r.entry.look.axis}=${r.entry.look.variant}` : '');
        const looks = [...new Set(p.more.map(lookId).filter(Boolean))];
        const rank = (r: ValueRow) => (r.axis ? 1 + axes.indexOf(r.axis) : 0);
        const look = (r: ValueRow) => looks.indexOf(lookId(r));
        p.more.sort((a, c) => rank(a) - rank(c) || look(a) - look(c) || sizeRank(a.rule) - sizeRank(c.rule));
      }
    }
  return [...places.values()];
}

const SOURCE_WORDS: Record<OwnStyleRule['source'], string> = {
  token: 'follows a site style',
  prop: 'follows the style each placement chooses',
  custom: 'custom value',
  removed: 'starting style taken away'
};

/**
 * A value's words, as the Inspector names it: "Editorial gap (28px)", "#f3efe6". A ratio reads as W:H even where the
 * Inspector names its preset ("Square"), so a design's looks compare as numbers down the column.
 */
function valueText(r: OwnStyleRule, tokens: TokenDef[], properties?: Record<string, { label?: string }>): string {
  if (r.source === 'removed') return 'Taken away';
  const def = STYLE_PROP_MAP[r.prop];
  const pair = def?.kind === 'ratio' ? parseRatioPair(r.value) : null;
  if (pair) return `${pair.w}:${pair.h}`;
  // A code part's own variable, following a site style: that style's name.
  if (!def && r.token) {
    const t = tokens.find((x) => x.id === r.token);
    if (t) return t.label;
  }
  const text = def ? describeStyleValue(def, r.value ?? undefined, tokens, properties) : '';
  return text || (typeof r.value === 'string' || typeof r.value === 'number' ? String(r.value) : 'Custom');
}

/** The value itself: a site style by its mark and name, a colour of its own by a swatch and its code, anything else as written. */
function Value({ r, text, tokens }: { r: OwnStyleRule; text: string; tokens: TokenDef[] }) {
  if (r.source === 'removed') return <span className="ss-own-value quiet">{text}</span>;
  const t = r.source === 'token' && r.token ? tokens.find((x) => x.id === r.token) : undefined;
  const def = STYLE_PROP_MAP[r.prop];
  if (t)
    return (
      <span className="ss-own-value linked">
        {/* A colour at part strength shows at that strength, as it paints; one written as a CSS variable, as the style it names. */}
        <Mark t={t} value={swatchOf(def, r, tokens) ?? followedText(tokens, t.id)} tokens={tokens} />
        <span>{text}</span>
      </span>
    );
  const colour = def?.kind === 'color' && typeof r.value === 'string' && !/var\(/.test(r.value);
  return (
    <span className="ss-own-value">
      {colour && <i className="ss-own-swatch" style={{ background: r.value as string }} aria-hidden="true" />}
      <span className={colour ? 'mono' : undefined}>{text}</span>
    </span>
  );
}

const swatchOf = (def: StylePropDef | undefined, r: OwnStyleRule, tokens: TokenDef[]): string | undefined => {
  const c = def && styleSwatch(def, r.value ?? undefined, tokens);
  return c && !c.includes('var(') ? c : undefined;
};

/** Where the list goes on coming back to it: the value last opened, by its key and its place among the rows. */
let opened: { workspace: string | undefined; key: string; index: number } | null = null;

/**
 * Elements with their own styles (#4083, #5944): every element across the site's pages, its shared header and footer,
 * its collection layouts and its own component designs that keeps style values of its own, grouped by where it is.
 * Each element lists the values it keeps by property: what each is (a site style by its name and mark, a value of its
 * own as written), at every size first and then at the sizes and in the looks that differ, so a design's looks compare
 * at a glance. Each value opens its control where it is set; coming back puts focus on that value again. Worked out
 * only while `active` (its tab is shown).
 */
export function OwnStyleList({ state, active }: { state: ProjectState; active: boolean }) {
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const workspace = useStore((s) => s.snapshot?.workspaceKey);
  // Packs replaced (a development theme reloaded) change what a design is compared with and which site styles there are.
  const packs = packsGeneration();
  const entries = useMemo(() => (active ? ownStyleChanges(state, refLabel) : []), [state, active, packs]);
  const tokens = useMemo(() => declaredTokens(state), [state, packs]);
  const places = useMemo(() => placesOf(state, entries), [state, entries]);

  // Coming back from a value opened here: focus it again (or the row now in its place, if it was reset), without
  // moving the list, and mark it until focus moves on so the eye finds it among its neighbours.
  useEffect(() => {
    const el = root.current;
    if (!el || !active) return;
    const restore = () => {
      const at = opened;
      if (!at || at.workspace !== workspace) return;
      opened = null;
      const rows = [...el.querySelectorAll<HTMLButtonElement>('button[data-own-row]')];
      const row = rows.find((b) => b.dataset.ownRow === at.key) ?? rows[Math.min(at.index, rows.length - 1)];
      if (!row) return;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'nearest' });
      // Tinted until focus moves on: back by pointer, there is no focus ring to find it by.
      row.classList.add('returned');
      row.addEventListener('blur', () => row.classList.remove('returned'), { once: true });
    };
    // Shown again after the jump hid the panel (or drawn anew after it was closed).
    let hidden = !el.checkVisibility();
    if (!hidden) restore();
    const io = new IntersectionObserver(() => {
      const now = !el.checkVisibility();
      if (hidden && !now) restore();
      hidden = now;
    });
    io.observe(el);
    return () => io.disconnect();
  }, [active, workspace]);

  // Rows scroll clear of the sticky place heading above them, however many lines it wraps to.
  useEffect(() => {
    const el = root.current;
    if (!el || !active) return;
    const ro = new ResizeObserver((seen) => {
      for (const s of seen) {
        const height = Math.ceil(s.borderBoxSize[0]?.blockSize ?? (s.target as HTMLElement).offsetHeight);
        // Hidden (the panel closed by a jump) measures nothing: keep the height it had.
        if (height > 0) (s.target.parentElement as HTMLElement | null)?.style.setProperty('--own-head', `${height}px`);
      }
    });
    for (const head of el.querySelectorAll('.ss-own-place')) ro.observe(head);
    return () => ro.disconnect();
  }, [active, places]);

  if (!active) return null;
  const open = (row: ValueRow, button: HTMLButtonElement) => {
    const rows = [...(root.current?.querySelectorAll<HTMLButtonElement>('button[data-own-row]') ?? [])];
    opened = { workspace, key: row.key, index: Math.max(0, rows.indexOf(button)) };
    openOwnStyle(row.entry, row.rule);
  };
  const propertiesOf = (o: OwnerRef) =>
    o.kind === 'component' && Object.hasOwn(state.components, o.id) ? state.components[o.id].properties : undefined;

  /** One value's row: `main` names the property, `sub` the look or size, `single` both on one line. */
  const valueButton = (
    b: Block,
    label: string,
    row: ValueRow,
    mode: 'main' | 'sub' | 'single',
    properties: Record<string, { label?: string }> | undefined,
    reachable: boolean,
    /** How much more than the sticky place heading a focused row keeps clear above it, so its element's name, its
     * property's and its group's come into view with it. */
    clear = 8
  ) => {
    const text = valueText(row.rule, tokens, properties);
    const which = row.qualifier ? (row.axis ? `${row.axis} ${row.qualifier}` : row.qualifier) : undefined;
    const content = (
      <>
        <span className="ss-own-label">
          {mode === 'sub' ? row.qualifier : label}
          {mode === 'single' && <span className="ss-own-where">{row.qualifier}</span>}
        </span>
        <Value r={row.rule} text={text} tokens={tokens} />
      </>
    );
    // Nowhere to open it (a shared header no page shows): the value alone, said as its place's heading explains.
    if (!reachable)
      return (
        <div className={`ss-own-row${mode === 'sub' ? ' sub' : ''}`}>
          {content}
          <span className="sr-only">, {SOURCE_WORDS[row.rule.source]}</span>
        </div>
      );
    return (
      <button
        type="button"
        className={`ss-own-row${mode === 'sub' ? ' sub' : ''}`}
        data-own-row={row.key}
        style={clear === 8 ? undefined : ({ '--own-clear': `${clear}px` } as CSSProperties)}
        aria-label={[b.title, label, ...(which ? [which] : []), text, SOURCE_WORDS[row.rule.source]].join(', ')}
        onClick={(ev) => open(row, ev.currentTarget)}
      >
        {content}
        <Pencil size={12} aria-hidden="true" className="ss-own-edit" />
      </button>
    );
  };

  return (
    <section ref={root} className="ss-own" aria-labelledby={titleId}>
      <div className="ss-group-label" id={titleId}>
        Elements with their own styles
      </div>
      <p className="ss-custom-intro">
        {entries.length
          ? ownStylesIntro(entries.flatMap((e) => e.rules))
          : 'No element sets style values of its own: every element follows the site styles it started with.'}
      </p>
      {places.map((place) => {
        const properties = propertiesOf(place.owner);
        const placeId = (pl: Place) => `${titleId}-${pl.key}`.replace(/[^A-Za-z0-9_-]/g, '_');
        return (
          <div
            className="ss-own-group"
            key={place.key}
            role="group"
            aria-labelledby={`${placeId(place)}-name ${placeId(place)}-kind`}
            data-own-owner={place.key}
          >
            <div className="ss-own-place">
              <PlaceIcon owner={place.owner} />
              <span className="ss-own-place-name" id={`${placeId(place)}-name`}>
                {place.label}
              </span>
              <span className="ss-own-place-kind" id={`${placeId(place)}-kind`}>
                {place.kind}
              </span>
            </div>
            {place.blocks.map((b) => {
              const blockId = `${titleId}-${place.key}-${b.key}`.replace(/[^A-Za-z0-9_-]/g, '_');
              return (
                <div
                  key={b.key}
                  className="ss-own-block"
                  role="group"
                  aria-labelledby={blockId}
                  data-own-node={b.nodeId}
                  data-own-part={b.partId}
                  data-own-item={b.itemId}
                >
                  <div className="ss-own-name" id={blockId}>
                    {b.title}
                  </div>
                  <ul className="ss-own-props">
                    {b.props.map((p, pi) => {
                      const label = propLabel(state, b, place.owner, p.prop);
                      // One value set only at one size reads on one line ("Size  Phone"); a look's stays under its
                      // property, where it reads as a look rather than as a size.
                      const single = !p.main && p.more.length === 1 && !p.more[0].axis ? p.more[0] : undefined;
                      // Sizes and looks under one property, or looks on two axes: each group under its own quiet name.
                      const sets = p.more.reduce<Array<{ axis?: string; rows: ValueRow[] }>>((out, row) => {
                        if (out.at(-1)?.axis !== row.axis || !out.length) out.push({ axis: row.axis, rows: [] });
                        out.at(-1)!.rows.push(row);
                        return out;
                      }, []);
                      const grouped = sets.length > 1;
                      // The element's name above its first property, and the property's own row above its first value
                      // when that row opens nothing, each kept in view with the first value focused under them.
                      const name = pi === 0 ? 26 : 0;
                      const subRow = (row: ValueRow, i: number, first: boolean) => (
                        <li key={row.key}>
                          {valueButton(
                            b,
                            label,
                            row,
                            'sub',
                            properties,
                            place.reachable,
                            // Each group's name above its first value; the element's and property's above the first.
                            i === 0 ? 8 + (grouped ? 24 : 0) + (first ? name + (p.main ? 0 : 28) : 0) : 8
                          )}
                        </li>
                      );
                      return (
                        <li key={p.prop} className="ss-own-prop" data-own-prop={p.prop}>
                          {single ? (
                            valueButton(b, label, single, 'single', properties, place.reachable, 8 + name)
                          ) : p.main ? (
                            valueButton(b, label, p.main, 'main', properties, place.reachable, 8 + name)
                          ) : (
                            <div className="ss-own-row head">
                              <span className="ss-own-label">{label}</span>
                            </div>
                          )}
                          {!single && p.more.length > 0 && (
                            <ul className="ss-own-more" aria-label={label}>
                              {grouped
                                ? sets.map((set, si) => {
                                    const setId = `${blockId}-${p.prop}-${set.axis ?? 'sizes'}`.replace(/[^A-Za-z0-9_-]/g, '_');
                                    return (
                                      <li key={set.axis ?? ''} className="ss-own-set">
                                        <div className="ss-own-axis" id={setId}>
                                          {set.axis ?? 'Sizes'}
                                        </div>
                                        <ul className="ss-own-set-rows" aria-labelledby={setId}>
                                          {set.rows.map((row, i) => subRow(row, i, si === 0))}
                                        </ul>
                                      </li>
                                    );
                                  })
                                : p.more.map((row, i) => subRow(row, i, true))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
