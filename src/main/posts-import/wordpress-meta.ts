/**
 * A WordPress item's meta as plain keys and values (#3690): what a WXR export keeps in an item's `wp:postmeta`
 * elements and a database dump in its `wp_postmeta` rows. The readers of SEO settings, sharing pictures and footnotes
 * take it, and page-builder layouts are read from its values, wherever the item came from.
 */
import type { Footnote } from '@shared/html-reader';

/** An item's meta values by key. A key WordPress keeps twice reads as its first value, as `get_post_meta(…, true)` does. */
export type PostMeta = ReadonlyMap<string, string>;

/** The meta of `pairs` (`meta_key`, `meta_value`), in WordPress's order. */
export function postMeta(pairs: Iterable<readonly [string, string]>): PostMeta {
  const meta = new Map<string, string>();
  for (const [key, value] of pairs) if (!meta.has(key)) meta.set(key, value);
  return meta;
}

/**
 * Every value of each meta key an item keeps more than once (#6204), in WordPress's order: what `add_post_meta` adds
 * under one key and `get_post_meta(…, false)` reads back. A PostMeta holds only the first; a custom field keeps them all.
 */
export type MetaRows = ReadonlyMap<string, readonly string[]>;

/** The keys `pairs` (`meta_key`, `meta_value`) hold more than once, each with all its values in order; undefined when none is. */
export function repeatedMeta(pairs: Iterable<readonly [string, string]>): MetaRows | undefined {
  const all = new Map<string, string[]>();
  for (const [key, value] of pairs) {
    const values = all.get(key);
    if (values) values.push(value);
    else all.set(key, [value]);
  }
  for (const [key, values] of all) if (values.length < 2) all.delete(key);
  return all.size ? all : undefined;
}

/**
 * The meta keys a plugin's item names the post it belongs to by (#6223), beside WordPress's own parent: WP Recipe
 * Maker's recipe card, which the old site gives its post's address.
 */
export const PARENT_META_KEYS: readonly string[] = ['wprm_parent_post_id'];

/** The IDs of the posts an item belongs to: WordPress's parent, and any a plugin's meta names. */
export function parentIdsOf(item: { parent: string; meta: PostMeta }): string[] {
  const ids = [item.parent, ...PARENT_META_KEYS.map((k) => item.meta.get(k) ?? '')].map((id) => id.trim());
  return ids.filter((id) => /^[1-9]\d*$/.test(id));
}

/**
 * A block-editor post's footnotes (WordPress 6.3 and later), which it keeps in its `footnotes` meta rather than its
 * HTML: each note's ID and text, in order. Empty when it has none, or they can't be read.
 */
export function footnotesOf(meta: PostMeta): Footnote[] {
  const value = meta.get('footnotes');
  if (value === undefined) return [];
  let list: unknown;
  try {
    list = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((f: unknown) => {
    const { id, content } = (f && typeof f === 'object' ? f : {}) as Partial<Record<string, unknown>>;
    return typeof id === 'string' && id && typeof content === 'string' ? [{ id, content }] : [];
  });
}
