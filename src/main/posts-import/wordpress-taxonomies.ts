/**
 * A WordPress site's own taxonomies (#6153): what the site says of each one beside its terms. Its name, when what
 * registered it keeps one (Advanced Custom Fields' `acf-taxonomy` items, Custom Post Type UI's `cptui_taxonomies`
 * option); and the folder its terms' archives are served from, only when the site's own addresses say it (the rewrite
 * rules a database keeps). A folder is never guessed from a taxonomy's key: a plugin may serve `location` at `/suburb/`.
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

/** Whether `key` names one of the site's own taxonomies, whose terms an import keeps as a grouping of their own. */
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
 * Whether a taxonomy called `language` is the site's own (#6153): registered through ACF or CPT UI (`labels`), on a site
 * that keeps no Polylang translations. Any other is Polylang's, which a posts-only export may show by nothing else.
 */
export const ownsLanguage = (
  terms: readonly WordPressTerm[],
  items: readonly WordPressItem[],
  labels: ReadonlyMap<string, string>
): boolean =>
  labels.has('language') &&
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

/**
 * The names the site's own taxonomies were registered with, by key: Advanced Custom Fields' (its published
 * `acf-taxonomy` items: the key and plural name its settings keep, or the item's title) first, then Custom Post Type
 * UI's (`cptui`, its option as the database keeps it).
 */
export function registeredLabels(items: readonly WordPressItem[], cptui?: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const item of items) {
    if (item.type !== 'acf-taxonomy' || item.status !== 'publish') continue;
    const settings = phpUnserialize(item.content.slice(0, 100_000));
    if (!isObj(settings) || settings.active === false || settings.active === 0) continue;
    const key = typeof settings.taxonomy === 'string' ? settings.taxonomy.trim() : '';
    const labels = settings.labels;
    const label = plainLabel(isObj(labels) ? labels.name : undefined) || plainLabel(item.title);
    if (isOwnTaxonomy(key, true) && label && !out.has(key)) out.set(key, label);
  }
  const registered = cptui ? phpUnserialize(cptui) : undefined;
  if (isObj(registered))
    for (const [key, entry] of Object.entries(registered)) {
      const label = isObj(entry) ? plainLabel(entry.label) : '';
      if (isOwnTaxonomy(key, true) && label && !out.has(key)) out.set(key, label);
    }
  return out;
}

/** One part of an address as a rewrite rule spells it literally: no pattern's characters. */
const LITERAL_PART = /^[\p{L}\p{N}_~%-]+$/u;
/** A term archive's rule: its literal folder, then the term's slug alone or with its parents' (`(.+?)`). */
const TERM_RULE = /^(.+?)\/(\(\[\^\/\]\+\)|\(\.\+\?\))\/\?\$$/;
/** What it asks WordPress for: the taxonomy's query variable set to the term, or the taxonomy and term named. */
const TERM_QUERY = /^index\.php\?(?:([a-z0-9_-]{1,32})=\$matches\[1\]|taxonomy=([a-z0-9_-]{1,32})&term=\$matches\[1\])$/;

/**
 * The folder each of `taxonomies` (the site's own, by key) serves its terms' archives from, from the site's rewrite
 * rules (`rewrite_rules`, PHP's serialized form, in WordPress's order): the literal folder of the rule that sends
 * `<folder>/<slug>/` to the taxonomy's term, which holds the permalink structure's front and `index.php/` when the site's
 * addresses have them. `hierarchical`: the rule takes a term's parents' slugs before its own. A folder an earlier rule
 * already takes is never a later one's, as WordPress matches the first; a taxonomy two folders lead to, or one whose
 * query variable is not its key, has none here.
 */
export function rewriteArchives(rules: string, taxonomies: ReadonlySet<string>): Map<string, { folder: string; hierarchical: boolean }> {
  const read = rules ? phpUnserialize(rules) : undefined;
  const found = new Map<string, { folder: string; hierarchical: boolean } | null>();
  if (!isObj(read)) return new Map();
  const claimed = new Set<string>();
  for (const [pattern, query] of Object.entries(read)) {
    const rule = TERM_RULE.exec(pattern.replace(/^\^/, ''));
    if (!rule || typeof query !== 'string') continue;
    const folder = rule[1];
    const parts = folder.split('/');
    // Each part a word, not a pattern; `index.php` first for addresses through it, as WordPress writes it.
    if (!parts.every((p, i) => LITERAL_PART.test(p) || (i === 0 && p === 'index.php'))) continue;
    // The first rule for a folder is the one WordPress follows, whichever taxonomy a later one names.
    const lowered = folder.toLowerCase();
    if (claimed.has(lowered)) continue;
    claimed.add(lowered);
    const asked = TERM_QUERY.exec(query.trim());
    const taxonomy = asked?.[1] ?? asked?.[2];
    if (!taxonomy || !taxonomies.has(taxonomy)) continue;
    const archive = { folder: parts.map(decodePart).join('/'), hierarchical: rule[2] === '(.+?)' };
    const was = found.get(taxonomy);
    // Two folders for one taxonomy: which its terms' links name can't be told.
    found.set(taxonomy, was === undefined ? archive : was && was.folder === archive.folder ? was : null);
  }
  const out = new Map<string, { folder: string; hierarchical: boolean }>();
  for (const [taxonomy, archive] of found)
    if (archive && archive.folder.split('/').every((p) => p && p !== '.' && p !== '..')) out.set(taxonomy, archive);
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
 * The site's own taxonomies (#6153), each `terms` or `items` name, by key: with its registered name (registeredLabels)
 * and its archives' folder (`archives`, a database's rewriteArchives) when the site says.
 */
export function siteTaxonomies(
  terms: readonly WordPressTerm[],
  items: readonly WordPressItem[],
  labels: ReadonlyMap<string, string>,
  archives: ReadonlyMap<string, { folder: string; hierarchical: boolean }> = new Map()
): WordPressTaxonomy[] {
  const out: WordPressTaxonomy[] = [];
  for (const key of [...ownTaxonomyKeys(terms, items, labels)].sort()) {
    const label = labels.get(key);
    const archive = archives.get(key);
    out.push({
      key,
      ...(label ? { label } : {}),
      ...(archive ? { folder: archive.folder, ...(archive.hierarchical ? { hierarchical: true as const } : {}) } : {})
    });
  }
  return out;
}

/**
 * Every own taxonomy key the site's terms and items name, and each it registered (`labels`, registeredLabels) though
 * it has no terms left.
 */
export function ownTaxonomyKeys(
  terms: readonly WordPressTerm[],
  items: readonly WordPressItem[],
  labels: ReadonlyMap<string, string>
): Set<string> {
  const keys = new Set<string>();
  const language = ownsLanguage(terms, items, labels);
  for (const t of terms) if (isOwnTaxonomy(t.taxonomy, language)) keys.add(t.taxonomy);
  for (const item of items) for (const t of item.terms) if (isOwnTaxonomy(t.taxonomy, language)) keys.add(t.taxonomy);
  for (const key of labels.keys()) if (isOwnTaxonomy(key, language)) keys.add(key);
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
