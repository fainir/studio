/**
 * The starter's sample content a project made from a WordPress site can leave behind with its import (#6130): the
 * starter's pages nobody has touched since it made them, the shared header's and footer's buttons that lead to them, and
 * the catalogue's sample contact details the shared header and footer list. Left in, an imported pottery school still
 * sends its visitors to a fictional interiors studio's Contact page, address and telephone number.
 *
 * Worked out against the project as the import leaves it (checkPlan's), so a link the import itself makes to a starter
 * page counts. A starter page anything that stays links to (Home's own sections, a page the author edited or imported,
 * an old address, a WordPress menu the review offers) stays, and the review says why: pointing that link anywhere else
 * would make it a working link to the wrong place. Home, a page the author has edited, and a page an imported one could
 * take the place of (#3097, whichever way that was chosen) are never touched; nor is a header or footer the author has
 * changed since the starter made it, but for its tagline and copyright line while they still say the kit's words
 * exactly (#6243): a rename alone changes the footer.
 */
import type { EditOperation } from '@shared/ops';
import type { InstanceNode, LinkValue, ProjectState, PropSchema } from '@shared/types';
import type { PostImportStarterContent } from '@shared/api';
import { isUntouchedStarterPage } from '@catalogue/starters';
import { isUntouchedStarterPart } from '@shared/starter-parts';
import { holdsSampleContact } from '@shared/sample-contact';
import { labelKeyFor } from '@shared/component-props';
import { redirectsToPage } from '@shared/redirects';
import { notFoundLinks } from '@shared/not-found';
import { COPYRIGHT_PROP, TAGLINE_PROP, shownCopyright, taglinePlacements } from '@shared/site-name';
import { isStarterTagline, plainStarterCopyright } from '@pipeline/sample-content';
import { formerPageLinkUses, type PageLinkUse } from '@engine/page-links';
import { dropOwnMenuLinks } from '@engine/header-order';
import { shellMenus } from '@engine/tree';
import { applyOperations } from '@pipeline/apply';
import type { PlannedMenu } from './menus';

/** The starter's sample content an import can take away with it, and the operations that do, after the import's own. */
export interface StarterContent {
  preview: PostImportStarterContent;
  operations: EditOperation[];
  /** The pages that go, by ID, in the order they do. */
  pageIds: string[];
}

/** What the sample content is worked out from, besides the project before and after the import. */
export interface StarterContentOptions {
  /** The starter pages an imported page could take the place of (#3097): never touched here. */
  offered?: readonly string[];
  /** The WordPress menus the review offers, whose links keep the pages they lead to. */
  menus?: readonly PlannedMenu[];
  /** At most these pages go: the ones the review listed, when the import that commits differs from the one it checked. */
  only?: ReadonlySet<string>;
  /**
   * The description the starter gave the project, which its footer's tagline says: the project's own before the import
   * by default, which the author may have cleared since without the footer following (carrySiteDescription).
   */
  starterDescription?: string;
}

type ShellPart = 'header' | 'footer';
const PARTS: readonly ShellPart[] = ['header', 'footer'];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const words = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/** A label as the review quotes it: short enough to read in a sentence. */
const quoted = (v: string) => `“${v.length > 60 ? `${v.slice(0, 59).trimEnd()}…` : v}”`;

/** Each instance placed in the shared header or footer. */
function shellInstances(state: ProjectState, part: ShellPart): InstanceNode[] {
  const tree = state.site.shell?.[part];
  return Object.values(tree?.nodes ?? {}).filter((n): n is InstanceNode => isRecord(n) && n.kind === 'instance');
}

/** Why a link that stays keeps its starter page: what it is called, and where it is. */
function linkReason(u: PageLinkUse): string {
  if (u.card) return `${u.where} lists it`;
  const label = words(u.label);
  const named = label ? quoted(label) : 'A link';
  if (u.owner.kind === 'shell') return `${named} in the ${u.where.toLowerCase()} leads to it`;
  if (u.owner.kind === 'page') return `${named} on ${u.where} leads to it`;
  return `${named} in ${quoted(u.where)} leads to it`;
}

/**
 * The sample content `before` (the project as reviewed) has that `after` (the project as the import leaves it) can go
 * without, or null when there is none. Each change is checked by the engine in turn: one it refuses is left out, so the
 * operations never refuse the import they follow.
 */
export function starterContent(
  before: ProjectState,
  after: ProjectState,
  { offered = [], menus = [], only, starterDescription = before.site.description }: StarterContentOptions = {}
): StarterContent | null {
  const homeId = after.site.homePageId;
  const takenBy = new Set(offered);
  // The pages a WordPress menu goes to: one chosen for the header or footer would lose its link to a page that went.
  const inMenus = new Map<string, string>();
  for (const m of menus)
    for (const it of m.items) if (it.link?.type === 'page' && !inMenus.has(it.link.target)) inMenus.set(it.link.target, m.name);
  // The not-found page's recovery links are the author's: a starter makes none.
  const recovery = new Set(notFoundLinks(after.site).flatMap((l) => (l.link.type === 'page' ? [l.link.target] : [])));
  const kept = new Map<string, string>();
  const going = new Set<string>();
  for (const id of before.site.pageOrder) {
    // Still the starter's, before the import and after it: Home, and a page an imported one takes the place of, never are.
    if (id === homeId || takenBy.has(id) || !own(after.pages, id) || (only && !only.has(id))) continue;
    if (!isUntouchedStarterPage(before, id) || !isUntouchedStarterPage(after, id)) continue;
    const menu = inMenus.get(id);
    if (menu) kept.set(id, `The WordPress menu ${quoted(menu)} has a link to it`);
    else if (recovery.has(id)) kept.set(id, 'The not-found page leads to it');
    else if (redirectsToPage(after, id).length) kept.set(id, 'An old address sends visitors to it');
    else going.add(id);
  }
  // The shared header and footer as the starter made them: their buttons to a page that goes go with it, and their
  // sample contact details go. One the author has changed is theirs, and a link it holds keeps its page.
  const untouched = PARTS.filter((part) => isUntouchedStarterPart(before, { kind: 'shell', part }));
  /** Where a link is set on its own in an untouched header or footer: the instance and the property that hold it. */
  const shellButton = (state: ProjectState, link: LinkValue) => {
    for (const part of untouched)
      for (const n of shellInstances(state, part))
        for (const [prop, v] of Object.entries(n.props ?? {})) if (v === link) return { part, nodeId: n.id, prop };
    return null;
  };
  type Button = { part: ShellPart; nodeId: string; prop: string; pageId: string };
  const buttons = new Map<string, Button>();
  let holders = new Map<string, Set<string>>();
  let order: string[] = [];
  // Until nothing more has to stay: a page kept keeps the pages it links to.
  for (;;) {
    buttons.clear();
    // The links taken out with the pages: their own items in the header's and footer's menus. A header or footer the
    // author has changed keeps every link it has.
    const probe: ProjectState = { ...after, site: structuredClone(after.site) };
    for (const id of going) dropOwnMenuLinks(probe, id);
    for (const part of PARTS) if (!untouched.includes(part)) probe.site.shell[part] = after.site.shell[part];
    // Which of the pages that go link to which: each goes before the pages it links to.
    holders = new Map<string, Set<string>>([...going].map((id) => [id, new Set<string>()]));
    const blocked = new Map<string, string>();
    for (const u of going.size ? formerPageLinkUses(probe, going) : []) {
      const target = u.link.target;
      // A link on a page that goes too goes with it, once that page goes first; a card there is taken out either way.
      if (u.owner.kind === 'page' && going.has(u.owner.id)) {
        if (!u.card && u.owner.id !== target) holders.get(target)!.add(u.owner.id);
        continue;
      }
      const at = u.owner.kind === 'shell' && !u.card ? shellButton(probe, u.link) : null;
      if (at) buttons.set(`${at.part}\u0000${at.nodeId}\u0000${at.prop}`, { ...at, pageId: target });
      else if (!blocked.has(target)) blocked.set(target, linkReason(u));
    }
    order = [];
    const left = new Set([...going].filter((id) => !blocked.has(id)));
    for (let moved = true; moved;) {
      moved = false;
      for (const id of left) {
        if ([...holders.get(id)!].some((h) => left.has(h))) continue;
        order.push(id);
        left.delete(id);
        moved = true;
      }
    }
    // Pages that link to each other, none of which can go first, stay.
    for (const id of left) blocked.set(id, `${quoted(after.pages[[...holders.get(id)!].find((h) => left.has(h))!].title)} links to it`);
    if (!blocked.size) break;
    for (const [id, reason] of blocked) {
      kept.set(id, reason);
      going.delete(id);
    }
  }
  // Each change as the engine makes it after the import's, in turn: one it refuses (a locked header, say) is left out,
  // and a page it won't remove stays, saying why, with the button that leads to it and the pages it links to.
  let state = after;
  const operations: EditOperation[] = [];
  const accept = (ops: EditOperation[]): string | null => {
    try {
      state = applyOperations(state, ops).state;
      operations.push(...ops);
      return null;
    } catch (e) {
      return (e as Error).message.replace(/^Operation \d+ \([\w.]+\): /, '').replace(/\.$/, '');
    }
  };
  // The rows of a list in the header or footer (the footer's Contact column) that show one of the sample details. Never
  // a menu's links: a WordPress menu chosen for it takes their place earlier in the same change.
  const contact: string[] = [];
  const sample = (item: unknown) => holdsSampleContact(JSON.stringify(item ?? null));
  for (const part of untouched) {
    const menuNodes = new Set(shellMenus(after, part).map((m) => m.node.id));
    for (const n of shellInstances(after, part)) {
      const schemas: Record<string, PropSchema> = after.components[n.definitionId]?.properties ?? {};
      for (const [prop, value] of Object.entries(n.props ?? {})) {
        if (prop === 'links' && menuNodes.has(n.id)) continue;
        if (own(schemas, prop)?.type !== 'list' || !Array.isArray(value) || !value.some(sample)) continue;
        const owner = { kind: 'shell', id: part };
        const rows = value.filter((item) => !sample(item));
        if (accept([{ type: 'instance.setProp', owner, nodeId: n.id, prop, value: structuredClone(rows) } as EditOperation])) continue;
        for (const item of value.filter(sample)) {
          const shown = isRecord(item) ? words(item.label) || words(Object.values(item).find((v) => typeof v === 'string')) : '';
          if (shown) contact.push(shown);
        }
      }
    }
  }
  // The footer's tagline, while it still says the starter's description once the site's no longer does: a cleared
  // description leaves the tagline as it was (carrySiteDescription), so the starter's business would still sign every page.
  // A tagline of the kit's own that is no description (#6243) goes too, word for word the kit's in a footer changed
  // otherwise (a rename changes it): nothing the import brings takes its place.
  let tagline: string | undefined;
  const said = words(starterDescription);
  const footerWas = (nodeId: string, prop: string) =>
    own((before.site.shell.footer?.nodes[nodeId] as InstanceNode | undefined)?.props, prop);
  if (after.site.shell.footer)
    for (const { node } of taglinePlacements(after)) {
      const text = own(node.props, TAGLINE_PROP);
      if (typeof text !== 'string' || !words(text) || text !== footerWas(node.id, TAGLINE_PROP)) continue;
      const described = untouched.includes('footer') && !!said && words(text) === said && words(after.site.description) !== said;
      if (!described && !isStarterTagline(before, text)) continue;
      const owner = { kind: 'shell', id: 'footer' };
      if (!accept([{ type: 'instance.setProp', owner, nodeId: node.id, prop: TAGLINE_PROP, value: '' } as EditOperation]))
        tagline = words(text);
    }
  // The footer's copyright line, while it still adds the kit's sample business to the site's name (#6243): it keeps the
  // holder and the year, and loses the rest. The site's name the import brings is followed there already, so the line
  // is read as the import leaves it; a line word for word the kit's is its sample in a footer changed otherwise too.
  let copyright: PostImportStarterContent['copyright'];
  if (after.site.shell.footer)
    for (const n of shellInstances(after, 'footer')) {
      const line = own(n.props, COPYRIGHT_PROP);
      if (typeof line !== 'string') continue;
      const plain = plainStarterCopyright(after, line);
      if (plain === null || plain === line) continue;
      const owner = { kind: 'shell', id: 'footer' };
      if (!accept([{ type: 'instance.setProp', owner, nodeId: n.id, prop: COPYRIGHT_PROP, value: plain } as EditOperation]))
        copyright = { line: shownCopyright(line), plain: shownCopyright(plain) };
    }
  const pages: PostImportStarterContent['pages'] = [];
  const pageIds: string[] = [];
  const buttonRows: PostImportStarterContent['buttons'] = [];
  const stayed = new Set<string>();
  for (const id of order) {
    const page = after.pages[id];
    const holder = [...holders.get(id)!].find((h) => stayed.has(h));
    if (holder) {
      kept.set(id, `${quoted(after.pages[holder].title)} links to it`);
      stayed.add(id);
      continue;
    }
    // Its buttons in the header and footer go first, words and all: a button with nowhere to go is no button.
    const ops: EditOperation[] = [];
    const labels: string[] = [];
    for (const { part, nodeId, prop, pageId } of buttons.values()) {
      if (pageId !== id) continue;
      const owner = { kind: 'shell', id: part };
      ops.push({ type: 'instance.setProp', owner, nodeId, prop, value: { type: 'none', target: '' } } as EditOperation);
      const labelKey = labelKeyFor(prop);
      const label = own((after.site.shell[part].nodes[nodeId] as InstanceNode).props, labelKey);
      if (typeof label !== 'string') continue;
      ops.push({ type: 'instance.setProp', owner, nodeId, prop: labelKey, value: '' } as EditOperation);
      if (words(label)) labels.push(words(label));
    }
    const refused = accept([...ops, { type: 'page.remove', pageId: id } as EditOperation]);
    if (refused) {
      kept.set(id, `It can’t be removed now: ${refused}`);
      stayed.add(id);
      continue;
    }
    pages.push({ title: page.title, route: page.route });
    pageIds.push(id);
    for (const label of labels) buttonRows.push({ label, route: page.route });
  }
  if (!operations.length) return null;
  return {
    preview: {
      pages,
      buttons: buttonRows,
      contact,
      ...(tagline ? { tagline } : {}),
      ...(copyright ? { copyright } : {}),
      kept: [...kept].map(([id, reason]) => ({ title: after.pages[id].title, route: after.pages[id].route, reason }))
    },
    operations,
    pageIds
  };
}

/**
 * The operations that take the sample content `offer` lists away after an import's own `importing`, when those it was
 * worked out with would be refused there (#6130): worked out again from the project as `importing` leaves it, and never
 * more pages than the review listed. None when the import itself would be refused: that refusal is the one the author sees.
 */
export function starterContentAfter(
  state: ProjectState,
  importing: EditOperation[],
  offer: StarterContent,
  options: StarterContentOptions
): EditOperation[] {
  let after: ProjectState;
  try {
    after = applyOperations(state, importing).state;
  } catch {
    return [];
  }
  return starterContent(state, after, { ...options, only: new Set(offer.pageIds) })?.operations ?? [];
}
