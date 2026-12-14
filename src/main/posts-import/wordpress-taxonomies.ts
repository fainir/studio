/**
 * A WordPress site's own taxonomies (#6153): what the site says of each one beside its terms. Its name, and whether its
 * terms had pages a visitor could open (#6209), when what registered it keeps them (Advanced Custom Fields'
 * `acf-taxonomy` items, Custom Post Type UI's `cptui_taxonomies` option); and the folder its terms' archives are served
 * from, only when the site's own addresses say it (the rewrite rules a database keeps). A folder is never guessed from a
 * taxonomy's key: a plugin may serve `location` at `/suburb/`.
 */
import { phpUnserialize, type Value } from './siteorigin';
import type { WordPressItem, WordPressTaxonomy, WordPressTerm } from './wordpress-site';

/** A taxonomy key as WordPress allows one. */
export const TAXONOMY_KEY = /^[a-z0-9_-]{1,32}$/;

/**
 * Taxonomies whose terms are never the author's groupings: WordPress's own, those of its categories and tags (read on
 * their own), and the flags and links plugins keep as terms (WooCommerce's product type and visibility, Polylang's
 * translations and WPML's translation priorities; Polylang's languages: isOwnTaxonomy).
 */
export const INTERNAL_TAXONOMIES: ReadonlySet<string> = new Set([
  'category',
  'post_tag',
  'post_format',
  'nav_menu',
  'link_category',
  'wp_theme',
  'wp_template_part_area',
  'wp_pattern_category',
  'product_type',
  'product_visibility',
  'post_translations',
  'term_language',
  'term_translations',
  'translation_priority'
]);

// An object's own names, which no record keyed by taxonomy can hold safely.
const OBJECT_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
/**
 * Whether `key` names one of the site's own taxonomies. `language` is Polylang's language of each post, unless the site
 * registered a taxonomy of that key itself (`ownLanguage`, ownsLanguage).
 */
export const isOwnTaxonomy = (key: string, ownLanguage = false): boolean =>
  TAXONOMY_KEY.test(key) && !INTERNAL_TAXONOMIES.has(key) && !OBJECT_NAMES.has(key) && (key !== 'language' || ownLanguage);

/** The taxonomies only Polylang keeps, besides its `language`. */
const POLYLANG = new Set(['post_translations', 'term_language', 'term_translations']);
/**
 * Whether a taxonomy called `language` is the site's own (#6153): registered through ACF or CPT UI (`registered`), on a site
 * that keeps no Polylang translations. Any other is Polylang's, which a posts-only export may show by nothing else.
 */
export const ownsLanguage = (
  terms: readonly WordPressTerm[],
  items: readonly WordPressItem[],
  registered: ReadonlyMap<string, RegisteredTaxonomy>
): boolean =>
  registered.has('language') &&
  !terms.some((t) => POLYLANG.has(t.taxonomy)) &&
  !items.some((i) => i.terms.some((t) => POLYLANG.has(t.taxonomy)));

const isObj = (v: Value | undefined): v is { [key: string]: Value } => !!v && typeof v === 'object' && !Array.isArray(v);

/** A name as a site shows it: one line, at most 60 characters (a grouping's longest). */
function plainLabel(v: Value | undefined): string {
  return typeof v === 'string'
    ? v
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
        .trim()
    : '';
}

/** What registered one of the site's own taxonomies (ACF or CPT UI) says of it. */
export interface RegisteredTaxonomy {
  /** Its plural name, when the registration keeps one. */
  label?: string;
  /**
   * Its terms had no pages a visitor could open (#6209): `publicly_queryable` off, or `public` off with
   * `publicly_queryable` left to follow it, as WordPress reads them. A taxonomy only the admin uses (an
   * `editorial_review`'s `legal-hold`), whose terms an import keeps from public archives. A rewrite rule says nothing
   * of it: WordPress writes one for a private taxonomy's archives too, which it then refuses to show.
   */
  private?: true;
}

/** PHP's truth of a value, which `(bool)` gives: false for false, 0, '', '0', null and an empty array. */
const phpTrue = (v: Value): boolean =>
  !(v === false || v === 0 || v === '' || v === '0' || v === null || (typeof v === 'object' && !Object.keys(v).length));

/**
 * Whether ACF's settings for a taxonomy keep its terms from public pages: ACF casts `publicly_queryable` as saved with
 * PHP's `(bool)`, and fills in its own default (on) where a record has none, whatever `public` is.
 */
function acfPrivate(settings: { [key: string]: Value }): boolean {
  return settings.publicly_queryable !== undefined && !phpTrue(settings.publicly_queryable);
}

/**
 * Whether CPT UI's entry for a taxonomy keeps its terms from public pages: CPT UI turns a switch off only for the word
 * `false`, and an empty `publicly_queryable` (an older entry's, or `0`) follows `public`.
 */
function cptuiPrivate(entry: { [key: string]: Value }): boolean {
  const shown = entry.public !== 'false';
  const queryable = entry.publicly_queryable;
  return !(queryable === undefined || !phpTrue(queryable) ? shown : queryable !== 'false');
}

/**
 * What registered the site's own taxonomies says of each, by key (#6153, #6209): Advanced Custom Fields' published
 * `acf-taxonomy` items (the key, plural name and visibility their settings keep, or the item's title) and Custom Post
 * Type UI's (`cptui`, its option as the database keeps it). A taxonomy both register takes ACF's name when it has one,
 * and is private when either keeps it so: which registers it last can't be told. One registered in code is in neither.
 */
export function registeredTaxonomies(items: readonly WordPressItem[], cptui?: string): Map<string, RegisteredTaxonomy> {
  const out = new Map<string, RegisteredTaxonomy>();
  const add = (key: string, label: string, hidden: boolean) => {
    if (!isOwnTaxonomy(key, true)) return;
    const was = out.get(key);
    const name = was?.label || label;
    out.set(key, { ...(name ? { label: name } : {}), ...(was?.private || hidden ? { private: true as const } : {}) });
  };
  for (const item of items) {
    if (item.type !== 'acf-taxonomy' || item.status !== 'publish') continue;
    const settings = phpUnserialize(item.content.slice(0, 100_000));
    if (!isObj(settings) || settings.active === false || settings.active === 0) continue;
    const key = typeof settings.taxonomy === 'string' ? settings.taxonomy.trim() : '';
    const labels = settings.labels;
    add(key, plainLabel(isObj(labels) ? labels.name : undefined) || plainLabel(item.title), acfPrivate(settings));
  }
  const registered = cptui ? phpUnserialize(cptui) : undefined;
  if (isObj(registered))
    for (const [key, entry] of Object.entries(registered)) if (isObj(entry)) add(key, plainLabel(entry.label), cptuiPrivate(entry));
  return out;
}

/** One part of an address as a rewrite rule spells it literally: no pattern's characters. */
const LITERAL_PART = /^[\p{L}\p{N}_~%-]+$/u;
/** A term archive's rule: its literal folder, then the term's slug alone or with its parents' (`(.+?)`). */
const TERM_RULE = /^(.+?)\/(\(\[\^\/\]\+\)|\(\.\+\?\))\/\?\$$/;
/** What it asks WordPress for: the taxonomy's query variable set to the term, or the taxonomy and term named. */
const TERM_QUERY = /^index\.php\?(?:([a-z0-9_-]{1,32})=\$matches\[1\]|taxonomy=([a-z0-9_-]{1,32})&term=\$matches\[1\])$/;

/** Plugins' own taxonomies they register in code, always with public pages: WooCommerce's product categories and tags. */
const PUBLIC_PLUGIN_TAXONOMIES: ReadonlySet<string> = new Set(['product_cat', 'product_tag']);

/** A taxonomy's archive as a database's rewrite rules serve it (rewriteTaxonomies). */
export interface RewriteArchive {
  folder: string;
  hierarchical: boolean;
}

/**
 * The folder each of `taxonomies` (the site's own, by key) serves its terms' archives from, from the site's rewrite
 * rules (`rewrite_rules`, PHP's serialized form, in WordPress's order): the literal folder of the rule that sends
 * `<folder>/<slug>/` to the taxonomy's term, which holds the permalink structure's front and `index.php/` when the site's
 * addresses have them. `hierarchical`: the rule takes a term's parents' slugs before its own. A folder an earlier rule
 * already takes is never a later one's, as WordPress matches the first; a taxonomy two folders lead to, or one whose
 * query variable is not its key, has none here.
 *
 * And `unserved` (#6209): each of `taxonomies` no rule asks WordPress for by its key at all, when the site has rules
 * (the caller passes none for a site with plain addresses). A hint that the site kept its terms from public pages, never
 * proof: one registered without addresses of its own (`rewrite` off) still served `?neighbourhood=kalk-bay`, and one
 * with a query variable of another name is asked for by that.
 */
export function rewriteTaxonomies(
  rules: string,
  taxonomies: ReadonlySet<string>
): { archives: Map<string, RewriteArchive>; unserved: Set<string> } {
  const read = rules ? phpUnserialize(rules) : undefined;
  const found = new Map<string, RewriteArchive | null>();
  if (!isObj(read) || !Object.keys(read).length) return { archives: new Map(), unserved: new Set() };
  const claimed = new Set<string>();
  const asked = new Set<string>();
  for (const [pattern, query] of Object.entries(read)) {
    if (typeof query !== 'string') continue;
    for (const taxonomy of queried(query)) asked.add(taxonomy);
    const rule = TERM_RULE.exec(pattern.replace(/^\^/, ''));
    if (!rule) continue;
    const folder = rule[1];
    const parts = folder.split('/');
    // Each part a word, not a pattern; `index.php` first for addresses through it, as WordPress writes it.
    if (!parts.every((p, i) => LITERAL_PART.test(p) || (i === 0 && p === 'index.php'))) continue;
    // The first rule for a folder is the one WordPress follows, whichever taxonomy a later one names.
    const lowered = folder.toLowerCase();
    if (claimed.has(lowered)) continue;
    claimed.add(lowered);
    const term = TERM_QUERY.exec(query.trim());
    const taxonomy = term?.[1] ?? term?.[2];
    if (!taxonomy || !taxonomies.has(taxonomy)) continue;
    const archive = { folder: parts.map(decodePart).join('/'), hierarchical: rule[2] === '(.+?)' };
    const was = found.get(taxonomy);
    // Two folders for one taxonomy: which its terms' links name can't be told.
    found.set(taxonomy, was === undefined ? archive : was && was.folder === archive.folder ? was : null);
  }
  const archives = new Map<string, RewriteArchive>();
  for (const [taxonomy, archive] of found)
    if (archive && archive.folder.split('/').every((p) => p && p !== '.' && p !== '..')) archives.set(taxonomy, archive);
  return { archives, unserved: new Set([...taxonomies].filter((t) => !asked.has(t))) };
}

/** {@link rewriteTaxonomies}' archives alone. */
export const rewriteArchives = (rules: string, taxonomies: ReadonlySet<string>): Map<string, RewriteArchive> =>
  rewriteTaxonomies(rules, taxonomies).archives;

/** The taxonomies a rule's query asks WordPress for: each query variable, and the one `taxonomy=` names. */
function queried(query: string): string[] {
  const at = query.indexOf('?');
  if (at < 0) return [];
  const out: string[] = [];
  for (const pair of query.slice(at + 1).split('&')) {
    const [name, value = ''] = pair.split('=');
    out.push(name === 'taxonomy' ? value : name);
  }
  return out;
}

function decodePart(s: string): string {
  try {
    const d = decodeURIComponent(s);
    return d.includes('/') ? s : d;
  } catch {
    return s;
  }
}

/**
 * The site's own taxonomies (#6153), each `terms` or `items` name, by key: with its registered name and visibility
 * (`registered`, registeredTaxonomies) and its archives' folder (`archives`, a database's rewriteTaxonomies) when the
 * site says, and whether no rule asks for an unregistered one (`unserved`, #6209).
 */
export function siteTaxonomies(
  terms: readonly WordPressTerm[],
  items: readonly WordPressItem[],
  registered: ReadonlyMap<string, RegisteredTaxonomy>,
  archives: ReadonlyMap<string, RewriteArchive> = new Map(),
  unserved: ReadonlySet<string> = new Set()
): WordPressTaxonomy[] {
  const out: WordPressTaxonomy[] = [];
  for (const key of [...ownTaxonomyKeys(terms, items, registered)].sort()) {
    const said = registered.get(key);
    const label = said?.label;
    // A private one's terms come to no archive here, whatever rule WordPress kept for its addresses.
    const archive = said?.private ? undefined : archives.get(key);
    out.push({
      key,
      ...(label ? { label } : {}),
      ...(said ? { public: !said.private } : PUBLIC_PLUGIN_TAXONOMIES.has(key) ? { public: true } : {}),
      ...(archive ? { folder: archive.folder, ...(archive.hierarchical ? { hierarchical: true as const } : {}) } : {}),
      ...(!said && unserved.has(key) ? { unserved: true as const } : {})
    });
  }
  return out;
}

/**
 * Every own taxonomy key the site's terms and items name, and each it registered (`registered`, registeredTaxonomies)
 * though it has no terms left.
 */
export function ownTaxonomyKeys(
  terms: readonly WordPressTerm[],
  items: readonly WordPressItem[],
  registered: ReadonlyMap<string, RegisteredTaxonomy>
): Set<string> {
  const keys = new Set<string>();
  const language = ownsLanguage(terms, items, registered);
  for (const t of terms) if (isOwnTaxonomy(t.taxonomy, language)) keys.add(t.taxonomy);
  for (const item of items) for (const t of item.terms) if (isOwnTaxonomy(t.taxonomy, language)) keys.add(t.taxonomy);
  for (const key of registered.keys()) if (isOwnTaxonomy(key, language)) keys.add(key);
  return keys;
}

/**
 * Each term of `taxonomy` under another, by its slug as an address spells it: its parents' slugs before its own
 * (`essen/kuchen`), as WordPress makes a hierarchical term's link (#4103). A slug that reads as two parts of an address
 * once decoded is no one part of one; a slug two terms share is left to neither.
 */
export function termPaths(terms: readonly WordPressTerm[], taxonomy: string): Record<string, string> {
  const byId = new Map(terms.filter((t) => t.taxonomy === taxonomy).map((t) => [t.id, t]));
  const out: Record<string, string> = {};
  for (const t of byId.values()) {
    if (!t.parent) continue;
    const path = [decodeSlug(t.slug)];
    const seen = new Set([t.id]);
    for (let up = byId.get(t.parent); up && !seen.has(up.id); up = up.parent ? byId.get(up.parent) : undefined) {
      seen.add(up.id);
      path.unshift(decodeSlug(up.slug));
    }
    if (path.length > 1 && path.every((p) => p && !p.includes('/')) && !Object.hasOwn(out, path[path.length - 1]))
      out[path[path.length - 1]] = path.join('/');
  }
  return out;
}

/**
 * The terms each term of `taxonomy` is under, by its slug (decoded), nearest first (#6285): WordPress lists a category's
 * posts on each of its parents' archives too, so an item filed under a child is filed under its parents here. A slug
 * two terms share is left to neither, as a parent's chain that loops ends where it does.
 */
export function termAncestors(terms: readonly WordPressTerm[], taxonomy: string): Map<string, WordPressTerm[]> {
  const byId = new Map(terms.filter((t) => t.taxonomy === taxonomy).map((t) => [t.id, t]));
  const slugCount = new Map<string, number>();
  for (const t of byId.values()) slugCount.set(decodeSlug(t.slug), (slugCount.get(decodeSlug(t.slug)) ?? 0) + 1);
  const out = new Map<string, WordPressTerm[]>();
  for (const t of byId.values()) {
    const slug = decodeSlug(t.slug);
    if (!t.parent || slugCount.get(slug) !== 1) continue;
    const up: WordPressTerm[] = [];
    const seen = new Set([t.id]);
    for (let p = byId.get(t.parent); p && !seen.has(p.id); p = p.parent ? byId.get(p.parent) : undefined) {
      seen.add(p.id);
      up.push(p);
    }
    if (up.length) out.set(slug, up);
  }
  return out;
}

function decodeSlug(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The names of plugins' own taxonomies, which they register in code an import can't read. */
const PLUGIN_LABELS: Record<string, string> = { product_cat: 'Product categories', product_tag: 'Product tags' };

/** A taxonomy's name from its key, for one whose site registered none the import can read: `tax_feature` is "Tax feature". */
export function taxonomyLabel(key: string): string {
  if (Object.hasOwn(PLUGIN_LABELS, key)) return PLUGIN_LABELS[key];
  // A WooCommerce product attribute (`pa_color`) by the attribute's own name.
  const words = key
    .replace(/^pa_(?=.)/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return words ? (words[0].toUpperCase() + words.slice(1)).slice(0, 60) : key;
}
