/**
 * A WordPress site's navigation menus (#3706), read from its `nav_menu` terms and `nav_menu_item` items, and a block
 * theme's from its published `wp_navigation` posts (#6220), whatever the site was read from: each menu's links in the
 * order the site shows them, nested as it nests them, and where each goes among what the import brings. The plan
 * (plan.ts) turns them into links of the project's header or footer menu.
 */
import { htmlToPlain } from '@shared/html-reader';
import { termNameKey } from '@shared/collections';
import { parseBlocks, type Block } from './gutenberg';
import { clipLabel } from './menus';
import { ownGrouping, type SourceGrouping, type SourceMenu, type SourceMenuItem, type SourceMenuTarget } from './source';
import { isOwnTaxonomy } from './wordpress-taxonomies';
import type { WordPressItem, WordPressSite } from './wordpress-site';

/** The meta of a menu item a menu is made from: what it points at, its address, the item it is under, how it opens. */
export const MENU_ITEM_META: ReadonlySet<string> = new Set([
  '_menu_item_type',
  '_menu_item_object',
  '_menu_item_object_id',
  '_menu_item_menu_item_parent',
  '_menu_item_url',
  '_menu_item_target'
]);

/** The longest label read: a menu's own field shortens it further, and the review shows what it keeps. */
const LABEL_CHARS = 200;
/** The most links read of one menu, and the most menus read: a menu longer than this is no site's navigation. */
const MAX_MENU_ITEMS = 500;
const MAX_MENUS = 50;
/** The longest ID a menu is chosen by: the review sends it back to commit. */
export const MENU_ID_CHARS = 200;

/** What the conversion knows of the site, for finding where each menu item goes. */
export interface MenuContext {
  /** The post or page this read brings for the site's item `id`. */
  imported(id: string): { kind: 'post' | 'page'; key: string } | undefined;
  /** The ID of the page that listed the site's latest posts (`page_for_posts`), which the collection's index is here. */
  postsPage?: string;
  /** That page's old address, as a path a static site writes (`/journal/`): a custom link to it goes to the index too (#6127). */
  postsPath?: string;
  /** The post or page this read brings at an old address of the site, as a path a static site writes (`/about/`). */
  atPath(path: string): { kind: 'post' | 'page'; key: string } | undefined;
  /** Why the site's item `item` (a post, page or other type's) is not brought by this read. */
  why(item: Pick<WordPressItem, 'type' | 'status' | 'password' | 'id'>): string;
  /** The site's own address (`https://example.com/blog`), whose path is its Home: empty when it names none. */
  home: string;
  /**
   * The site was read from its export, which has every item of each post type it brings: a type it has none of was left
   * out of it (#6203). A database or backup is read with some items filtered out, so it never says so.
   */
  exported?: boolean;
}

const plain = (html: string) =>
  clipLabel(
    htmlToPlain(html.slice(0, LABEL_CHARS * 20))
      .replace(/\s+/g, ' ')
      .trim(),
    LABEL_CHARS
  );

/** A path as a static site writes it: decoded, with a slash at each end. */
function sitePath(pathname: string): string {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    // As written.
  }
  if (!p.startsWith('/')) p = `/${p}`;
  return p.endsWith('/') ? p : `${p}/`;
}

/**
 * What became of a block menu (#6220): read as one of the menus, or left out because WordPress fills every block it
 * holds as it shows each page (a list of the site's pages, a search box), which `rebuild` names. One not here holds no
 * link to read, or is past the most menus read.
 */
export type BlockMenuRead = { read: true } | { rebuild: string[] };

/**
 * The menus of `site` whose items are `items` (its `nav_menu_item` items, in the site's order), with the number of those
 * items that are in no menu read; and first the block menus of `navigation` (its published `wp_navigation` posts,
 * #6220), with what became of each. Read before the conversion lets go of the site's items: the titles a link with no
 * words of its own takes are looked up among them.
 */
export function wordpressMenus(
  site: WordPressSite,
  items: readonly WordPressItem[],
  ctx: MenuContext,
  navigation: readonly WordPressItem[] = []
): { menus: SourceMenu[]; left: number; blocks: Map<WordPressItem, BlockMenuRead> } {
  // Each menu by its slug, in the order the site defines them; a menu its items name that the site doesn't define, after.
  const bySlug = new Map<string, { id: string; name: string; locations: string[]; items: WordPressItem[] }>();
  for (const t of site.terms) {
    if (t.taxonomy !== 'nav_menu' || !t.slug || bySlug.has(t.slug)) continue;
    const locations = site.menus?.find((m) => m.term.id === t.id)?.locations ?? [];
    bySlug.set(t.slug, { id: t.id || t.slug, name: t.name, locations: [...locations], items: [] });
  }
  let left = 0;
  // Each item once, by its ID, which the links under it name it by: a second with the same ID (a damaged export) is left.
  const seen = new Set<string>();
  for (const item of items) {
    const membership = item.terms.find((t) => t.taxonomy === 'nav_menu' && t.slug);
    const again = !!item.id && seen.has(item.id);
    seen.add(item.id);
    // Only a published item shows in its menu: WordPress keeps the Customizer's unsaved ones as drafts.
    if (!membership || item.status !== 'publish' || again) {
      left++;
      continue;
    }
    let menu = bySlug.get(membership.slug);
    if (!menu) bySlug.set(membership.slug, (menu = { id: membership.slug, name: membership.name, locations: [], items: [] }));
    menu.items.push(item);
  }
  // A menu is chosen by its ID: one too long to send back is left, its items with it.
  const menus = [...bySlug.values()].filter((m) => m.items.length && (m.id.length <= MENU_ID_CHARS || ((left += m.items.length), false)));
  // A block theme's menus come first (#6220): a site keeps its classic menus after it moves to a block theme, which
  // never shows them, and makes a block menu only in the block editor.
  const read = new Map<WordPressItem, BlockMenuRead>();
  const blocks: Array<{ id: string; name: string; links: BlockLink[] }> = [];
  // Each chosen by an ID no other menu has: a second with the same post ID (a damaged export) is left.
  const taken = new Set(menus.map((m) => m.id));
  for (const nav of navigation) {
    const id = `wp_navigation:${nav.id}`;
    if (!POST_ID.test(nav.id) || taken.has(id)) continue;
    taken.add(id);
    const { links, linked } = blockMenuLinks(nav);
    // A menu with no link of its own, only blocks WordPress fills (its default one lists the site's pages), is no menu
    // to place: the review says what it showed is to rebuild. One of unreadable links alone is left as unread.
    if (!linked) {
      const rebuild = links.filter((l) => l.dynamic !== DAMAGED).map((l) => l.label);
      if (rebuild.length) read.set(nav, { rebuild: [...new Set(rebuild)] });
    } else if (blocks.length < MAX_MENUS) {
      blocks.push({ id, name: nav.title, links });
      read.set(nav, { read: true });
    }
  }
  const room = Math.max(0, MAX_MENUS - blocks.length);
  for (const m of menus.slice(room)) left += m.items.length;
  const kept = menus.slice(0, room);

  // The site's items the menus link to, for their titles and why one isn't imported: one pass over the site.
  const wanted = new Set<string>();
  for (const m of kept) for (const it of m.items) if (meta(it, '_menu_item_type') === 'post_type') wanted.add(objectId(it));
  for (const m of blocks) for (const l of m.links) if (l.spec?.type === 'post_type') wanted.add(l.spec.objectId);
  const targets = new Map<string, WordPressItem>();
  // The post types the site's items have, for naming a type a menu links to that none of them is (#6203).
  const types = new Set<string>();
  if (wanted.size)
    for (const it of site.items) {
      types.add(it.type);
      if (wanted.has(it.id) && !targets.has(it.id)) targets.set(it.id, it);
    }

  let origin = '';
  let homePath = '/';
  try {
    const home = new URL(ctx.home);
    if (/^https?:$/.test(home.protocol)) {
      origin = home.origin;
      homePath = sitePath(home.pathname);
    }
  } catch {
    // An export that names no address of its own: a link to it is one to somewhere else.
  }

  const out: SourceMenu[] = [];
  const names = new Set(kept.map((m) => plain(m.name) || 'Untitled menu'));
  for (const m of blocks) {
    const read: SourceMenuItem[] = m.links.map((l) => {
      const { target, fallback } = l.home
        ? { target: { kind: 'home' as const }, fallback: 'Home' }
        : l.dynamic
          ? { target: { kind: 'lost' as const, why: l.dynamic } }
          : blockTarget(l.spec!, site, targets, types, ctx, origin, homePath);
      return {
        id: l.id,
        ...(l.parent ? { parent: l.parent } : {}),
        label: l.label || fallback || 'Untitled',
        ...(l.newTab ? { newTab: true as const } : {}),
        target
      };
    });
    const name = plain(m.name) || 'Navigation';
    // Told apart from a classic menu of the same name, which the site may no longer show.
    out.push({ id: m.id, name: names.has(name) ? `${name} (block theme)` : name, locations: [], items: read });
  }
  for (const m of kept) {
    const ordered = inMenuOrder(m.items);
    const links = ordered.slice(0, MAX_MENU_ITEMS);
    left += ordered.length - links.length;
    const read: SourceMenuItem[] = links.map(({ item, parent }) => {
      const { target, fallback } = targetOf(classicLink(item), site, targets, types, ctx, origin, homePath);
      const label = plain(item.title) || fallback || 'Untitled';
      return {
        id: item.id,
        ...(parent ? { parent } : {}),
        label,
        ...(meta(item, '_menu_item_target') === '_blank' ? { newTab: true as const } : {}),
        target
      };
    });
    out.push({ id: m.id, name: plain(m.name) || 'Untitled menu', locations: m.locations, items: read });
  }
  return { menus: out, left, blocks: read };
}

/** What a menu link names as its target: a menu item's meta, or a navigation block's settings in the same terms. */
interface LinkSpec {
  /** `post_type`, `taxonomy`, `post_type_archive` or `custom`. */
  type: string;
  /** The post type or taxonomy it names. */
  object: string;
  objectId: string;
  url: string;
}

const classicLink = (item: WordPressItem): LinkSpec => ({
  type: meta(item, '_menu_item_type'),
  object: meta(item, '_menu_item_object'),
  objectId: objectId(item),
  url: meta(item, '_menu_item_url')
});

/** A link of a block menu (#6220): the site's Home, a target its settings name, or a block WordPress fills as it shows each page. */
interface BlockLink {
  id: string;
  parent?: string;
  label: string;
  newTab: boolean;
  spec?: LinkSpec;
  home?: true;
  /** Why a block that makes its links as WordPress shows the page can't come as they are: they are to rebuild here. */
  dynamic?: string;
}

/**
 * The blocks of a navigation menu that WordPress fills as it shows each page (#6220), with what the review calls each
 * and why its links don't come. Any other block a menu holds but these and its links is named by its block's name.
 */
const DYNAMIC_BLOCKS: Record<string, [string, string]> = {
  'page-list': [
    'Page list',
    'WordPress lists the site’s pages here as it shows each page: add a link to this menu for each page it should show'
  ],
  'page-list-item': ['Page list', 'WordPress lists the site’s pages here as it shows each page: add a link for each page it should show'],
  search: ['Search', 'it is a search box, which a menu here can’t hold'],
  'social-links': ['Social icons', 'social icons are not menu links: add a link for each profile it should show'],
  loginout: ['Log in', 'it is WordPress’s own login link, which the website here has no use for'],
  categories: [
    'Categories',
    'WordPress lists the site’s categories here as it shows each page: add a link for each category it should show'
  ]
};
/** Blocks a menu can hold that link nowhere and show nothing a link could: left out without a row. */
const QUIET_BLOCKS: ReadonlySet<string> = new Set(['spacer', 'site-logo', 'site-title']);

const POST_ID = /^[1-9]\d{0,19}$/;
const attr = (b: Block, key: string) => b.attrs[key];
/** A setting as text: a number only when JSON read it exactly, so a long ID never names another item. */
const attrText = (b: Block, key: string) => {
  const v = attr(b, key);
  return typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : '';
};

/** Where a navigation block's link goes, as a menu item's meta would say it. */
function blockSpec(b: Block): LinkSpec {
  const kind = attrText(b, 'kind');
  const type = attrText(b, 'type');
  const id = attrText(b, 'id').replace(/^\+?0*(?=\d)/, '');
  const url = attrText(b, 'url');
  const byId = POST_ID.test(id);
  if (byId && (kind === 'post-type' || (!kind && (type === 'post' || type === 'page'))))
    return { type: 'post_type', object: type || 'post', objectId: id, url };
  // The editor calls a tag's link `tag`; WordPress's taxonomy is `post_tag`.
  if (byId && (kind === 'taxonomy' || (!kind && (type === 'category' || type === 'tag' || type === 'post_tag'))))
    return { type: 'taxonomy', object: type === 'tag' ? 'post_tag' : type, objectId: id, url };
  return { type: 'custom', object: 'custom', objectId: '', url };
}

/** A block's name as the review shows it (`site-tagline` as “Site tagline”), its plugin's prefix left off. */
const blockLabel = (name: string) => {
  const words = name.replace(/^.*\//, '').replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Block';
};

/** Why a link block whose settings can't be read is left out. */
const DAMAGED = 'its settings in WordPress can’t be read';

/**
 * The links of a block menu (#6220), from its navigation blocks in the order it has them: a link, a submenu (whose
 * own link, if any, heads the links under it), the site's Home, and a row for each block WordPress fills itself or
 * whose settings can't be read; `linked` when any row read is a link. parseBlocks
 * bounds how deep they go.
 */
function blockMenuLinks(nav: WordPressItem): { links: BlockLink[]; linked: boolean } {
  const parsed = parseBlocks(nav.content);
  if (!parsed) return { links: [], linked: false };
  const out: BlockLink[] = [];
  let linked = false;
  let n = 0;
  // A link counts only when it is among the rows read, so a menu offered always has one to place.
  const add = (link: BlockLink) => {
    if (out.length >= MAX_MENU_ITEMS) return;
    out.push(link);
    if (!link.dynamic) linked = true;
  };
  const walk = (inner: ReadonlyArray<string | Block>, parent: string | undefined) => {
    for (const b of inner) {
      if (typeof b === 'string') continue;
      const id = `${nav.id}-${++n}`;
      const under = parent ? { parent } : {};
      const label = plain(attrText(b, 'label'));
      const isLink = b.name === 'navigation-link' || b.name === 'navigation-submenu' || b.name === 'home-link';
      // One whose settings can't be read is named, and a submenu's links are still read under it.
      const unread = isLink && b.damaged && !Object.keys(b.attrs).length;
      if (unread || b.name === 'navigation-link' || b.name === 'navigation-submenu') {
        const at = { id, ...under, newTab: false };
        add(
          unread
            ? { ...at, label: label || 'Untitled', dynamic: DAMAGED }
            : { ...at, label, newTab: attr(b, 'opensInNewTab') === true, spec: blockSpec(b) }
        );
        if (b.name === 'navigation-submenu') walk(b.inner, id);
      } else if (b.name === 'home-link') add({ id, ...under, label: label || 'Home', newTab: false, home: true });
      else if (QUIET_BLOCKS.has(b.name)) continue;
      // A group is read through; any other block holding links may show them only as it chooses (to signed-in
      // visitors, say), so it is one to rebuild.
      else if (b.name === 'group') walk(b.inner, parent);
      else {
        const [named, why] = Object.hasOwn(DYNAMIC_BLOCKS, b.name)
          ? DYNAMIC_BLOCKS[b.name]
          : [blockLabel(b.name), 'WordPress makes it as it shows each page, so a menu here can’t hold it: rebuild it by hand'];
        add({ id, ...under, label: label || named, newTab: false, dynamic: why });
      }
    }
  };
  walk(parsed, undefined);
  return { links: out, linked };
}

/**
 * The terms a block menu's links name by taxonomy and ID (#6220), as `taxonomy\nid`: a review keeps them with the site,
 * so a link to one of a grouping the import doesn't bring is named and left out the same when read again.
 */
export function blockMenuTerms(nav: WordPressItem): string[] {
  if (nav.type !== 'wp_navigation' || nav.status !== 'publish') return [];
  return blockMenuLinks(nav).links.flatMap((l) => (l.spec?.type === 'taxonomy' ? [`${l.spec.object}\n${l.spec.objectId}`] : []));
}

/**
 * Where a block menu's link goes: as a menu item naming the same target would, else, when the export doesn't hold
 * what its ID names, by the address the block keeps beside it.
 */
function blockTarget(
  spec: LinkSpec,
  site: WordPressSite,
  targets: ReadonlyMap<string, WordPressItem>,
  types: ReadonlySet<string>,
  ctx: MenuContext,
  origin: string,
  homePath: string
): { target: SourceMenuTarget; fallback?: string } {
  const found = targetOf(spec, site, targets, types, ctx, origin, homePath);
  if (spec.type !== 'custom' && spec.url && found.target.kind === 'lost' && !found.fallback) {
    const byUrl = targetOf({ type: 'custom', object: 'custom', objectId: '', url: spec.url }, site, targets, types, ctx, origin, homePath);
    // An address that can't be kept says no more than the ID did: the ID's reason, naming a type the export lacks (#6203).
    return byUrl.target.kind === 'lost' && found.target.absentType ? found : byUrl;
  }
  return found;
}

const meta = (item: WordPressItem, key: string) => (item.meta.get(key) ?? '').trim();
const objectId = (item: WordPressItem) => meta(item, '_menu_item_object_id').replace(/^\+?0*(?=\d)/, '');

/**
 * A menu's items in the order WordPress shows them: each under the item its meta says (one of the same menu, never in
 * a loop), siblings by their menu order, then as the site lists them; each item after the one it is under.
 */
function inMenuOrder(items: WordPressItem[]): Array<{ item: WordPressItem; parent?: string }> {
  const byId = new Map(items.filter((it) => it.id).map((it) => [it.id, it]));
  const parentOf = new Map<WordPressItem, string>();
  for (const it of items) {
    const p = meta(it, '_menu_item_menu_item_parent').replace(/^\+?0*(?=\d)/, '');
    if (!p || p === '0' || p === it.id || !byId.has(p)) continue;
    parentOf.set(it, p);
  }
  // An item whose chain of parents comes back to itself is at the top level: the loop is broken there.
  for (const it of items) {
    const seen = new Set<WordPressItem>([it]);
    for (let at = parentOf.get(it); at !== undefined;) {
      const up = byId.get(at)!;
      if (seen.has(up)) {
        parentOf.delete(it);
        break;
      }
      seen.add(up);
      at = parentOf.get(up);
    }
  }
  const rank = new Map(items.map((it, i) => [it, i]));
  const order = (it: WordPressItem) => (Number.isFinite(it.menuOrder) ? it.menuOrder : 0);
  const sorted = [...items].sort((a, b) => order(a) - order(b) || rank.get(a)! - rank.get(b)!);
  const children = new Map<string, WordPressItem[]>();
  const top: WordPressItem[] = [];
  for (const it of sorted) {
    const p = parentOf.get(it);
    if (p === undefined) top.push(it);
    else children.set(p, [...(children.get(p) ?? []), it]);
  }
  const out: Array<{ item: WordPressItem; parent?: string }> = [];
  // Each item once: two items sharing an ID (a damaged export) can't make a loop the check above didn't see.
  const visited = new Set<WordPressItem>();
  const visit = (it: WordPressItem, parent?: string) => {
    if (visited.has(it)) return;
    visited.add(it);
    out.push(parent ? { item: it, parent } : { item: it });
    for (const c of children.get(it.id) ?? []) visit(c, it.id);
  };
  for (const it of top) visit(it);
  return out;
}

/** The longest post type named of a link whose target is missing: a type's key is at most 20 characters in WordPress. */
const TYPE_CHARS = 40;

/**
 * Why a link to the site's item `id` of type `object` is left out when the source doesn't have that item: named by its
 * type and ID, so links with no words of their own tell apart, and with `absentType` when an export (`types`, the post
 * types it has) has no item of that type at all, as one leaves out a type that isn't set to be exported (#6203).
 */
function missingTarget(object: string, id: string, types: ReadonlySet<string> | null): SourceMenuTarget {
  const type = object.slice(0, TYPE_CHARS);
  if (!type || !/^[\w-]+$/.test(type)) return { kind: 'lost', why: 'what it links to is not in the export' };
  // A media file never comes as a page, whatever an export holds of them.
  if (object === 'attachment') return { kind: 'lost', why: 'it links to a media file, which the import doesn’t bring as a page' };
  const which = /^\d+$/.test(id) ? `“${type}” item ${id}` : `a “${type}” item`;
  if (!types || types.has(object)) return { kind: 'lost', why: `it links to ${which}, which is not in the export` };
  return { kind: 'lost', why: `it links to ${which}, and the export has no “${type}” items`, absentType: type };
}

/** Where a menu item goes, and the words a link with none of its own takes (its target's title or name). */
function targetOf(
  link: LinkSpec,
  site: WordPressSite,
  targets: ReadonlyMap<string, WordPressItem>,
  types: ReadonlySet<string>,
  ctx: MenuContext,
  origin: string,
  homePath: string
): { target: SourceMenuTarget; fallback?: string } {
  const { type, object } = link;
  if (type === 'post_type') {
    const id = link.objectId;
    const found = targets.get(id);
    const fallback = found ? plain(found.title) : undefined;
    if (!found) return { target: missingTarget(object, id, ctx.exported ? types : null) };
    if (found.type === 'attachment')
      return { target: { kind: 'lost', why: 'it links to a media file, which the import doesn’t bring as a page' }, fallback };
    const kind = found.type === 'page' ? 'page' : 'post';
    // The page that listed the latest posts is the collection's index here (#4102).
    if (kind === 'page' && ctx.postsPage && id === ctx.postsPage)
      return { target: { kind: 'index', postType: 'post', postsPage: true }, fallback };
    const brought = ctx.imported(id);
    if (brought) return { target: { kind: brought.kind, postId: id, key: brought.key }, fallback };
    return { target: { kind, postId: id, why: ctx.why(found) }, fallback };
  }
  if (type === 'taxonomy') {
    // A category's or tag's, or a term's of one of the site's own taxonomies, which is a grouping of its own (#6153).
    const taxonomy: SourceGrouping | null =
      object === 'category'
        ? 'categories'
        : object === 'post_tag'
          ? 'tags'
          : isOwnTaxonomy(object, !!site.taxonomies?.some((t) => t.key === 'language'))
            ? ownGrouping(object)
            : null;
    const term = site.terms.find((t) => t.taxonomy === object && t.id === link.objectId);
    const fallback = term ? plain(term.name) : undefined;
    if (!taxonomy) return { target: { kind: 'lost', why: 'it links to the archive of a grouping the import doesn’t bring' }, fallback };
    // One the site kept private (#6209), whose terms the import leaves out rather than give them public pages.
    if (site.taxonomies?.some((t) => t.key === object && t.public === false))
      return {
        target: { kind: 'lost', why: 'it links to a grouping the old site kept private, which the import doesn’t bring' },
        fallback
      };
    if (!term)
      return {
        target: {
          kind: 'lost',
          why: `its ${taxonomy === 'categories' ? 'category' : taxonomy === 'tags' ? 'tag' : 'term'} is not in the export`
        }
      };
    let slug = term.slug;
    try {
      slug = decodeURIComponent(term.slug);
    } catch {
      // As written.
    }
    // Another term of its taxonomy of its name, which only its slug tells it from (#6282).
    const name = termNameKey(plain(term.name));
    const namesake = site.terms.some((t) => t.taxonomy === term.taxonomy && t.id !== term.id && termNameKey(plain(t.name)) === name);
    return {
      target: { kind: 'term', taxonomy, label: plain(term.name), slug, ...(namesake ? { namesake: true as const } : {}) },
      fallback
    };
  }
  if (type === 'post_type_archive') return { target: { kind: 'index', postType: object } };
  // A custom link, by its address.
  const raw = link.url;
  if (!raw || raw === '#') return { target: { kind: 'none' } };
  if (/^(mailto|tel):/i.test(raw) || raw.startsWith('#')) return { target: { kind: 'url', url: raw }, fallback: raw };
  let url: URL;
  try {
    url = new URL(raw, origin ? `${origin}${homePath}` : undefined);
  } catch {
    return { target: { kind: 'lost', why: `its address (${raw.slice(0, 80)}) is not one a link can keep` } };
  }
  if (!/^https?:$/.test(url.protocol))
    return { target: { kind: 'lost', why: `its address (${raw.slice(0, 80)}) is not one a link can keep` } };
  // The page that listed the latest posts, by its ID, is the collection's index here (#4102).
  if (
    ctx.postsPage &&
    origin &&
    url.origin === origin &&
    sitePath(url.pathname) === homePath &&
    url.searchParams.get('page_id')?.trim() === ctx.postsPage
  )
    return { target: { kind: 'index', postType: 'post', postsPage: true }, fallback: url.href };
  // The old site's own pages are the imported ones: its address is the project's Home.
  if (origin && url.origin === origin && !url.search) {
    const path = sitePath(url.pathname);
    if (path === homePath && !url.hash) return { target: { kind: 'home' }, fallback: 'Home' };
    if (ctx.postsPath && !url.hash && path.toLowerCase() === ctx.postsPath.toLowerCase())
      return { target: { kind: 'index', postType: 'post', postsPage: true }, fallback: url.href };
    const at = url.hash ? undefined : ctx.atPath(path.toLowerCase());
    if (at) return { target: { kind: at.kind, postId: '', key: at.key }, fallback: url.href };
  }
  return { target: { kind: 'url', url: url.href }, fallback: url.href };
}
