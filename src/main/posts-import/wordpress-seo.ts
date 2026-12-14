/**
 * A WordPress post's search settings as its SEO plugin kept them in the post's meta (#1514): Yoast SEO's first, then
 * Rank Math's, then SEOPress's, then All in One SEO's (#6156), then The SEO Framework's (#6171), field by field. A value written with the plugin's placeholders (`%%title%% %%sep%%
 * %%sitename%%`) is filled in as the plugin filled it, from what the export holds about the item; the plugin's stock
 * title is left out, since the post's page shows its title and the site's name without one. The SEO Framework has no
 * placeholders: its title is written as it is, and it adds the site's name itself. When the site's backup names the one
 * plugin it runs (#6161), only that plugin's are read: the others' are what the site left behind.
 */
import { checkCanonicalUrl, seoText } from '@shared/seo';
import type { PostMeta } from './wordpress-meta';
import { phpUnserialize } from './siteorigin';
import { decodeEntities } from '@shared/html-entities';
import type { SourceSeo, SourceTerm } from './source';
import type { WordpressSeoPlugin, WordpressSeoSources } from '@shared/wordpress-migration';

/** The most characters of a search title or description read: the plan shortens what it keeps to the project's limits, and says so. */
const META_CHARS = 4000;

/**
 * All in One SEO's own table (`wp_aioseo_posts`) of an item, as a database's read keeps its row in the item's meta
 * (wordpress-dump.ts, #6156), under keys of the import's own. The plugin reads its settings from that table: its
 * `_aioseo_title` and `_aioseo_description` meta, all a WordPress export carries of it, are copies. `noindex` is `1`
 * or `0` only when the item's robots settings are its own rather than the site's defaults. Every key starts with
 * AIOSEO_TABLE_PREFIX, which no meta an export or a database's meta table gives is ever read under.
 */
export const AIOSEO_TABLE_PREFIX = 'aioseo_posts:';
export const AIOSEO_TABLE = {
  title: 'aioseo_posts:title',
  description: 'aioseo_posts:description',
  canonical: 'aioseo_posts:canonical_url',
  noindex: 'aioseo_posts:robots_noindex',
  nofollow: 'aioseo_posts:robots_nofollow',
  noarchive: 'aioseo_posts:robots_noarchive',
  nosnippet: 'aioseo_posts:robots_nosnippet',
  noimageindex: 'aioseo_posts:robots_noimageindex',
  image: 'aioseo_posts:og_image_custom_url',
  socialTitle: 'aioseo_posts:og_title',
  socialDescription: 'aioseo_posts:og_description',
  xTitle: 'aioseo_posts:twitter_title',
  xDescription: 'aioseo_posts:twitter_description',
  xUsesSocial: 'aioseo_posts:twitter_use_og'
} as const;

/**
 * The meta All in One SEO keeps copies of an item's settings in: what a WordPress export carries of them, and what tells
 * that the plugin has settings for the item. A review keeps every one (SEO_META_KEYS), so it tells the same again.
 */
export const AIOSEO_META: readonly string[] = [
  '_aioseo_title',
  '_aioseo_description',
  '_aioseo_keywords',
  '_aioseo_og_title',
  '_aioseo_og_description',
  '_aioseo_twitter_title',
  '_aioseo_twitter_description'
];

/** What the export says about an item that a placeholder can stand for. Empty or null: the export doesn't say. */
export interface SeoItem {
  title: string;
  /** The site's name. */
  site: string;
  /** The site's tagline: empty when it has none. */
  tagline: string;
  /** Its tagline, given for the static front page alone, whose title The SEO Framework follows with it instead (#6171). */
  frontTagline?: string;
  /** The excerpt the author wrote, as plain text. */
  excerpt: string;
  /** Its excerpt is held back, as the plugins hold back a password-protected post's. */
  protected: boolean;
  categories: SourceTerm[];
  tags: SourceTerm[];
  /** The site's categories' slugs by their term IDs, which a primary category is kept as. */
  categorySlugs: ReadonlyMap<string, string>;
  /** Those slugs alone: which categories the export lists. */
  listedSlugs: ReadonlySet<string>;
  /** The days it was published and last changed (`2019-03-01`). */
  date: string | null;
  modified: string | null;
  /** The author's display name. */
  author: string;
  /** The site's language (`en-US`), which dates are written in. */
  language: string;
}

/** What a placeholder can stand for, whatever a plugin calls it. */
type Value =
  | 'title'
  | 'site'
  | 'tagline'
  | 'sep'
  | 'page'
  | 'excerpt'
  | 'shortExcerpt'
  | 'ownExcerpt'
  | 'categories'
  | 'category'
  | 'primary'
  | 'chosen'
  | 'tags'
  | 'tag'
  | 'date'
  | 'modified'
  | 'author';

/** Placeholders all three plugins are read by: a post's title, the site's name, the separator, and the page number (none on a post's own page). */
const COMMON: Record<string, Value> = {
  title: 'title',
  post_title: 'title',
  sitename: 'site',
  sitetitle: 'site',
  site_title: 'site',
  sep: 'sep',
  page: 'page'
};

/**
 * Each plugin's meta keys, in the order they are read, how it writes a placeholder: `%%title%%` (Yoast, SEOPress),
 * or `%title%` and `%date(F j, Y)%` (Rank Math, whose names are lowercase), so other text with percent signs stays text;
 * and what its own placeholders stand for (a plugin's `category` is every category, or only one).
 */
const PLUGINS: ReadonlyArray<{
  name: string;
  /** How a migration record names it (#5770). */
  id: WordpressSeoPlugin;
  /** The meta keys of each setting, the first the item has read (even empty): All in One SEO's table before its copies. */
  title: readonly string[];
  description: readonly string[];
  socialTitle: readonly string[];
  socialDescription: readonly string[];
  /** Its words for X alone, which have no home of their own here. */
  xTitle: readonly string[];
  xDescription: readonly string[];
  canonical: readonly string[];
  /** How it writes a placeholder; absent when it has none, and its words are taken as written. */
  token?: RegExp;
  /** The placeholders the plugin knows, when it knows only some: any other match is text, as the plugin leaves it. */
  known?: ReadonlySet<string>;
  names: Record<string, Value>;
  /** The meta that stops it adding the site's name after a title of the post's own; absent when it never adds it. */
  bareTitle?: string;
}> = [
  {
    name: 'Yoast SEO',
    id: 'yoast',
    title: ['_yoast_wpseo_title'],
    description: ['_yoast_wpseo_metadesc'],
    socialTitle: ['_yoast_wpseo_opengraph-title'],
    socialDescription: ['_yoast_wpseo_opengraph-description'],
    xTitle: ['_yoast_wpseo_twitter-title'],
    xDescription: ['_yoast_wpseo_twitter-description'],
    canonical: ['_yoast_wpseo_canonical'],
    token: /%%([a-z0-9_-]+)%%/gi,
    names: {
      excerpt: 'excerpt',
      excerpt_only: 'ownExcerpt',
      category: 'categories',
      primary_category: 'primary',
      tag: 'tags',
      date: 'date',
      modified: 'modified',
      name: 'author'
    }
  },
  {
    name: 'Rank Math',
    id: 'rank-math',
    title: ['rank_math_title'],
    description: ['rank_math_description'],
    socialTitle: ['rank_math_facebook_title'],
    socialDescription: ['rank_math_facebook_description'],
    xTitle: ['rank_math_twitter_title'],
    xDescription: ['rank_math_twitter_description'],
    canonical: ['rank_math_canonical_url'],
    token: /%([a-z_]+)(?:\(([^()%]*)\))?%/g,
    names: {
      excerpt: 'excerpt',
      excerpt_only: 'ownExcerpt',
      category: 'category',
      categories: 'categories',
      tag: 'tag',
      tags: 'tags',
      date: 'date',
      modified: 'modified',
      name: 'author',
      post_author: 'author'
    }
  },
  {
    name: 'SEOPress',
    id: 'seopress',
    title: ['_seopress_titles_title'],
    description: ['_seopress_titles_desc'],
    socialTitle: ['_seopress_social_fb_title'],
    socialDescription: ['_seopress_social_fb_desc'],
    xTitle: ['_seopress_social_twitter_title'],
    xDescription: ['_seopress_social_twitter_desc'],
    canonical: ['_seopress_robots_canonical'],
    token: /%%([a-z0-9_-]+)%%/gi,
    names: {
      excerpt: 'shortExcerpt',
      post_excerpt: 'shortExcerpt',
      post_category: 'chosen',
      post_tag: 'tag',
      date: 'date',
      post_date: 'date',
      post_modified_date: 'modified',
      post_author: 'author'
    }
  },
  {
    name: 'All in One SEO',
    id: 'aioseo',
    title: [AIOSEO_TABLE.title, '_aioseo_title'],
    description: [AIOSEO_TABLE.description, '_aioseo_description'],
    socialTitle: [AIOSEO_TABLE.socialTitle, '_aioseo_og_title'],
    socialDescription: [AIOSEO_TABLE.socialDescription, '_aioseo_og_description'],
    xTitle: [AIOSEO_TABLE.xTitle, '_aioseo_twitter_title'],
    xDescription: [AIOSEO_TABLE.xDescription, '_aioseo_twitter_description'],
    canonical: [AIOSEO_TABLE.canonical],
    // A smart tag (`#post_title`, in any case) is a word of its own: `#post_titles` is text, as is a `#` before any word it doesn't know.
    token: /#([a-z0-9_]+)(?![a-z0-9_])/gi,
    // Every smart tag the plugin registers (its Utils/Tags.php), The Events Calendar's two included.
    known: new Set([
      'alt_tag',
      'archive_date',
      'archive_title',
      'attachment_caption',
      'attachment_description',
      'author_bio',
      'author_first_name',
      'author_last_name',
      'author_link',
      'author_link_alt',
      'author_name',
      'author_url',
      'blog_link',
      'blog_title',
      'categories',
      'category',
      'category_link',
      'category_link_alt',
      'current_date',
      'current_day',
      'current_month',
      'current_year',
      'custom_field',
      'description',
      'event_end_date',
      'event_start_date',
      'featured_image',
      'featured_image_url',
      'page_number',
      'parent_title',
      'permalink',
      'post_content',
      'post_date',
      'post_date_w3c',
      'post_day',
      'post_excerpt',
      'post_excerpt_only',
      'post_link',
      'post_link_alt',
      'post_modified_date',
      'post_modified_date_w3c',
      'post_month',
      'post_title',
      'post_year',
      'search_term',
      'separator_sa',
      'site_description',
      'site_link',
      'site_link_alt',
      'site_title',
      'tagline',
      'tax_name',
      'tax_parent_name',
      'taxonomy_description',
      'taxonomy_title'
    ]),
    names: {
      tagline: 'tagline',
      site_description: 'tagline',
      separator_sa: 'sep',
      page_number: 'page',
      post_excerpt: 'excerpt',
      post_excerpt_only: 'ownExcerpt',
      categories: 'categories',
      post_date: 'date',
      post_modified_date: 'modified',
      author_name: 'author'
    }
  },
  {
    // It reads the meta the Genesis theme's own settings left, so a site that used those is read by it too.
    name: 'The SEO Framework',
    id: 'seo-framework',
    title: ['_genesis_title'],
    description: ['_genesis_description'],
    socialTitle: ['_open_graph_title'],
    socialDescription: ['_open_graph_description'],
    xTitle: ['_twitter_title'],
    xDescription: ['_twitter_description'],
    canonical: ['_genesis_canonical_uri'],
    names: {},
    bareTitle: '_tsf_title_no_blogname'
  }
];

/** The separator a plugin puts between a post's title and the site's name unless its settings choose another. */
const SEPARATOR = '-';

/** The most words SEOPress takes of an excerpt. */
const SEOPRESS_EXCERPT_WORDS = 50;

/** The longest date format read: a date takes a few letters, and each costs time to write. */
const FORMAT_CHARS = 60;

/** A meta value as the plugin saved it, trimmed: empty when it has none. */
function metaText(meta: PostMeta, key: string): string {
  return meta.get(key)?.trim() ?? '';
}

/** The value of the first of `keys` the item has, empty or not: a plugin's own table speaks over its copies in meta. */
function firstText(meta: PostMeta, keys: readonly string[]): string {
  const key = keys.find((k) => meta.has(k));
  return key === undefined ? '' : metaText(meta, key);
}

/** The item's category the plugin's `key` meta marks as its primary one, if the item is in it. */
function primaryCategory(meta: PostMeta, key: string, about: SeoItem): SourceTerm | undefined {
  const slug = about.categorySlugs.get(metaText(meta, key));
  return slug ? about.categories.find((c) => c.slug === slug) : undefined;
}

const ORDINALS = new Intl.PluralRules('en', { type: 'ordinal' });

/** Date formatters by language and shape: making one costs far more than writing with it, and an export asks for many. */
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

export function dateFormatter(language: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${language} ${JSON.stringify(options)}`;
  let made = FORMATTERS.get(key);
  if (!made) {
    const all: Intl.DateTimeFormatOptions = { ...options, timeZone: 'UTC', calendar: 'gregory', numberingSystem: 'latn' };
    try {
      made = new Intl.DateTimeFormat([language || 'en-US', 'en-US'], all);
    } catch {
      // A language tag that is none.
      made = new Intl.DateTimeFormat('en-US', all);
    }
    // One export has one language and a few shapes: more than that is some other export's.
    if (FORMATTERS.size >= 32) FORMATTERS.clear();
    FORMATTERS.set(key, made);
  }
  return made;
}

/**
 * `day` (`2019-03-01`) in the site's `language`: written out in full, or as a PHP date `format` says. Undefined for a
 * format that asks for more than the day.
 */
export function writeDay(day: string, language: string, format: string | undefined): string | undefined {
  if (format && format.length > FORMAT_CHARS) return undefined;
  const at = new Date(`${day}T00:00:00Z`);
  const parts = (options: Intl.DateTimeFormatOptions) => dateFormatter(language, options);
  const full = parts({ year: 'numeric', month: 'long', day: 'numeric' });
  if (!format) return full.format(at);
  const [year, month, date] = day.split('-');
  /** A name as it reads beside the day, which in some languages is not how it reads alone. */
  const named = (options: Intl.DateTimeFormatOptions, type: 'month' | 'weekday') =>
    parts({ year: 'numeric', day: 'numeric', ...options })
      .formatToParts(at)
      .find((p) => p.type === type)?.value ?? '';
  const english = full.resolvedOptions().locale.startsWith('en');
  const letters: Record<string, () => string> = {
    d: () => date,
    j: () => String(Number(date)),
    S: () => (english ? (({ one: 'st', two: 'nd', few: 'rd' } as Record<string, string>)[ORDINALS.select(Number(date))] ?? 'th') : ''),
    D: () => named({ month: 'long', weekday: 'short' }, 'weekday'),
    l: () => named({ month: 'long', weekday: 'long' }, 'weekday'),
    m: () => month,
    n: () => String(Number(month)),
    M: () => named({ month: 'short' }, 'month'),
    F: () => named({ month: 'long' }, 'month'),
    Y: () => year,
    y: () => year.slice(2)
  };
  let out = '';
  for (const [, escaped, c] of format.matchAll(/\\(.)|(.)/g)) {
    if (escaped) out += escaped;
    else if (Object.hasOwn(letters, c)) out += letters[c]();
    else if (/[a-z]/i.test(c)) return undefined;
    else out += c;
  }
  return out;
}

/** What `value` is for the item, or undefined when the export doesn't say. */
function valueOf(value: Value, meta: PostMeta, about: SeoItem, format: string | undefined): string | undefined {
  const excerpt = about.protected ? undefined : about.excerpt;
  const list = (terms: SourceTerm[]) => terms.map((t) => t.label).join(', ') || undefined;
  /** The only category, which needs no marking as the primary one. */
  const only = about.categories.length === 1 ? about.categories[0] : undefined;
  // Options on a term placeholder (`%categories(limit=1)%`) say which terms to name: never name ones they leave out.
  if (format !== undefined && (value === 'categories' || value === 'category' || value === 'tags' || value === 'tag')) return undefined;
  switch (value) {
    case 'title':
      return about.title;
    case 'site':
      return about.site || undefined;
    case 'tagline':
      return about.tagline;
    case 'sep':
      return SEPARATOR;
    case 'page':
      return '';
    // With no excerpt of its own, a plugin makes one from the text by rules of its settings: never a guess here.
    case 'excerpt':
      return excerpt || undefined;
    case 'shortExcerpt':
      return excerpt?.split(/\s+/).slice(0, SEOPRESS_EXCERPT_WORDS).join(' ') || undefined;
    case 'ownExcerpt':
      return excerpt;
    case 'categories':
      return list(about.categories);
    case 'category':
      return about.categories[0]?.label;
    case 'primary':
      return (only ?? primaryCategory(meta, '_yoast_wpseo_primary_category', about))?.label;
    case 'chosen': {
      // A mark the export can't place (a Posts export lists no categories' IDs) is never guessed past. Where it lists
      // every category the post is in, a mark naming none of them is stale, and the first stands.
      const marked = metaText(meta, '_seopress_robots_primary_cat');
      if (
        !only &&
        /^[1-9]\d*$/.test(marked) &&
        !about.categorySlugs.has(marked) &&
        !about.categories.every((c) => c.slug && about.listedSlugs.has(c.slug))
      )
        return undefined;
      return (only ?? primaryCategory(meta, '_seopress_robots_primary_cat', about) ?? about.categories[0])?.label;
    }
    case 'tags':
      return list(about.tags);
    case 'tag':
      return about.tags[0]?.label;
    case 'date':
    case 'modified': {
      const day = value === 'date' ? about.date : about.modified;
      return day ? writeDay(day, about.language, format) : undefined;
    }
    case 'author':
      return about.author || undefined;
  }
}

type Filled = { text: string } | { stock: true } | { unknown: string };

/**
 * `raw`, plain text as the plugins save it (its character references read, never parsed as HTML), with its
 * placeholders filled in; or the placeholder that can't be; or, for a title, `stock` when it is only the post's title
 * and the site's name, as every page here is titled without one of its own.
 */
function fill(raw: string, plugin: (typeof PLUGINS)[number], meta: PostMeta, about: SeoItem, isTitle: boolean): Filled {
  const text = decodeEntities(raw.slice(0, META_CHARS), true);
  const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, META_CHARS);
  if (!plugin.token) {
    const after = about.frontTagline ?? about.site;
    const branded = isTitle && plugin.bareTitle && after && metaText(meta, plugin.bareTitle) !== '1';
    return { text: oneLine(branded ? `${text} ${SEPARATOR} ${after}` : text) };
  }
  const found = new Map<string, string>();
  const used = new Set<Value>();
  /** Whether a match is one of the plugin's placeholders, rather than text it leaves as it is. */
  const placeholder = (name: string) => !plugin.known || plugin.known.has(name.toLowerCase());
  for (const [whole, name, format] of text.matchAll(plugin.token)) {
    if (found.has(whole) || !placeholder(name)) continue;
    const key = name.toLowerCase();
    const value = Object.hasOwn(plugin.names, key) ? plugin.names[key] : Object.hasOwn(COMMON, key) ? COMMON[key] : undefined;
    const said = value ? valueOf(value, meta, about, format) : undefined;
    if (!value || said === undefined) return { unknown: key };
    found.set(whole, said.slice(0, META_CHARS));
    if (said) used.add(value);
  }
  const words = text.replace(plugin.token, (whole, name: string) => (placeholder(name) ? '' : whole)).replace(/[\s\-–—|·•:]+/g, '');
  if (isTitle && !words && used.has('title') && used.has('site') && [...used].every((v) => v === 'title' || v === 'site' || v === 'sep'))
    return { stock: true };
  const filled = text.replace(plugin.token, (whole, name: string) => (placeholder(name) ? (found.get(whole) ?? '') : whole));
  // A placeholder used many times never makes more text than a value read.
  return { text: oneLine(filled) };
}

/** A URL part with its percent escapes in capitals, so `%C3%A9` and `%c3%a9` are one letter; `%26` stays apart from `&`. */
const escapes = (s: string) => s.replace(/%[0-9a-f]{2}/gi, (e) => e.toUpperCase());

/** Whether `a` and `b` are one address, whatever slash ends its path and however its letters are escaped. */
function sameAddress(a: URL, b: URL): boolean {
  const path = (u: URL) => escapes(u.pathname.replace(/\/+$/, ''));
  return a.origin === b.origin && path(a) === path(b) && escapes(a.search) === escapes(b.search);
}

/** The note on two SEO plugins giving the post different values for `what`, and what the import `kept` (#2785). */
const disagree = (what: string, kept: string) => `Its SEO plugins disagree on its ${what}, so ${kept}: check it in Search & sharing.`;

const UNKEPT_ROBOTS = ['noimageindex', 'noarchive', 'nosnippet'] as const;

/** One setting as each plugin that says it does: `true` for the "no" directive, `false` for its opposite; undefined when they disagree. */
function agreed(said: boolean[]): { value?: boolean; conflict?: true } {
  if (!said.length) return {};
  // Two plugins that disagree (one the site has left behind): the site's own setting, never a guess.
  if (said.some((s) => s !== said[0])) return { conflict: true };
  return { value: said[0] };
}

/** The plugins read: only `only`, the one the site runs, when the backup says (#6161). */
const pluginsRead = (only: WordpressSeoPlugin | undefined) => (only ? PLUGINS.filter((p) => p.id === only) : PLUGINS);

/**
 * What the post's robots settings say, from every plugin or only `only` (#6161): `noindex` true asks search engines not
 * to list it and false to list it, `nofollow` true not to follow its links and false to follow them (#6158), each
 * undefined when it is left to the site; and the directives no page here can say, which are left out.
 */
function robots(
  meta: PostMeta,
  only: WordpressSeoPlugin | undefined
): {
  noindex?: boolean;
  indexConflict?: true;
  nofollow?: boolean;
  followConflict?: true;
  unkept: string[];
} {
  const index: boolean[] = [];
  const follow: boolean[] = [];
  const unkept = new Set<string>();
  /** A plugin's meta, or none for a plugin the site doesn't run. */
  const text = (id: WordpressSeoPlugin, key: string) => (!only || only === id ? metaText(meta, key) : '');
  const yoast = text('yoast', '_yoast_wpseo_meta-robots-noindex');
  if (yoast === '1') index.push(true);
  else if (yoast === '2') index.push(false);
  // Yoast keeps following as its own switch: 1 not to follow, 0 to follow (its default, often not saved at all).
  const yoastFollow = text('yoast', '_yoast_wpseo_meta-robots-nofollow');
  if (yoastFollow === '1') follow.push(true);
  else if (yoastFollow === '0') follow.push(false);
  // And its advanced directives as a list of words (`noimageindex,nosnippet`), or `none` or `-` for none.
  for (const word of text('yoast', '_yoast_wpseo_meta-robots-adv').slice(0, META_CHARS).toLowerCase().split(',')) unkept.add(word.trim());
  // Rank Math keeps its directives as a PHP-serialized list of words: `a:2:{i:0;s:7:"noindex";i:1;s:8:"nofollow";}`, read
  // as PHP reads it: past the NUL bytes and spaces a database dump can leave at its end, its words whatever their keys
  // and whatever else the list holds. One PHP can't read (cut short, its lengths wrong) says nothing.
  const rankText = text('rank-math', 'rank_math_robots')
    .slice(0, META_CHARS)
    .replace(/[\s\0]+$/, '');
  const rankList = rankText ? phpUnserialize(rankText) : undefined;
  const rank =
    rankList && typeof rankList === 'object'
      ? Object.values(rankList).flatMap((w) => (typeof w === 'string' ? [w.trim().toLowerCase()] : []))
      : [];
  if (rank.includes('noindex')) index.push(true);
  else if (rank.includes('index')) index.push(false);
  // A list of its own follows the links unless it says nofollow: Rank Math fills that in, so clearing the box says follow.
  if (rank.includes('nofollow')) follow.push(true);
  else if (rank.length) follow.push(false);
  for (const word of rank) unkept.add(word);
  const seopress = (key: string) => text('seopress', key).toLowerCase() === 'yes';
  if (seopress('_seopress_robots_index')) index.push(true);
  if (seopress('_seopress_robots_follow')) follow.push(true);
  if (seopress('_seopress_robots_imageindex')) unkept.add('noimageindex');
  if (seopress('_seopress_robots_archive')) unkept.add('noarchive');
  if (seopress('_seopress_robots_snippet')) unkept.add('nosnippet');
  // All in One SEO's table, only for an item whose robots settings are its own (#6156): 1 for the "no" directive, 0 not.
  if (!only || only === 'aioseo') {
    const said = (key: string, list: boolean[]) => {
      const v = metaText(meta, key);
      if (v === '1') list.push(true);
      else if (v === '0') list.push(false);
    };
    said(AIOSEO_TABLE.noindex, index);
    said(AIOSEO_TABLE.nofollow, follow);
    for (const word of UNKEPT_ROBOTS) if (metaText(meta, AIOSEO_TABLE[word]) === '1') unkept.add(word);
  }
  // The SEO Framework keeps each as a number: 1 on, -1 off whatever the site's setting, and 0, or none, left to the site.
  for (const [key, said] of [
    ['_genesis_noindex', index],
    ['_genesis_nofollow', follow]
  ] as const) {
    const n = Number(text('seo-framework', key));
    if (n >= 1) said.push(true);
    else if (n <= -1) said.push(false);
  }
  if (Number(text('seo-framework', '_genesis_noarchive')) >= 1) unkept.add('noarchive');
  const i = agreed(index);
  const f = agreed(follow);
  return {
    ...(i.value !== undefined ? { noindex: i.value } : {}),
    ...(i.conflict ? { indexConflict: true as const } : {}),
    ...(f.value !== undefined ? { nofollow: f.value } : {}),
    ...(f.conflict ? { followConflict: true as const } : {}),
    unkept: UNKEPT_ROBOTS.filter((d) => unkept.has(d))
  };
}

/** The note on robots directives left out (#6158), each named as the plugin writes it. */
function unkeptNote(directives: readonly string[]): string {
  const named = directives.map((d) => `“${d}”`);
  const list = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
  return named.length > 1
    ? `Its SEO plugin’s ${list} robots settings were left out: pages here have no setting for them.`
    : `Its SEO plugin’s ${list} robots setting was left out: pages here have no setting for it.`;
}

/**
 * The search settings an item's SEO plugin gave it in its `meta`, the plugin each of those set came from (`sources`, for
 * the migration record, #5770; a canonical naming the item's own address sets none), and notes on what was left out. `about` is what the export says of
 * the item, which fills the plugins' placeholders, and `ownLink` the post's address on the old site, which a canonical address naming it leaves to
 * the new site (each page tells search engines its own). `only` is the one plugin the site runs, when its backup says
 * (#6161): only its settings are read, and the others never disagree with it.
 */
export function wordpressSeo(
  meta: PostMeta,
  about: SeoItem,
  ownLink: string,
  siteOrigin: string | undefined,
  only?: WordpressSeoPlugin
): { seo?: SourceSeo; sources?: WordpressSeoSources; notes: string[] } {
  const plugins = pluginsRead(only);
  const seo: SourceSeo = {};
  const sources: WordpressSeoSources = {};
  const notes: string[] = [];
  for (const [field, what] of TEXT_FIELDS) {
    const social = field === 'socialTitle' || field === 'socialDescription';
    let refused: string | undefined;
    /** Sharing words that couldn't be filled in, as written, for when another plugin's stand instead. */
    let lost: { plugin: string; words: string } | undefined;
    let kept: (typeof PLUGINS)[number] | undefined;
    for (const plugin of plugins) {
      const raw = firstText(meta, plugin[field]);
      if (!raw) continue;
      const f = fill(raw, plugin, meta, about, field === 'title');
      if (kept) {
        // A plugin the site left behind with words of its own that differ from the kept ones (#2785).
        if ('text' in f && f.text && seoText(f.text) !== seoText(seo[field])) {
          notes.push(disagree(what, `${kept.name}’s was kept`));
          break;
        }
        continue;
      }
      if ('stock' in f) break;
      if ('unknown' in f) {
        if (social) lost ??= { plugin: plugin.name, words: decodeEntities(raw.slice(0, META_CHARS), true) };
        // Sharing words are shown as written, so the author can write them again.
        refused ??= `Its ${what} was left out: it uses the SEO plugin’s “${f.unknown}” placeholder, which the import can’t fill in.${social ? ` It read: “${decodeEntities(raw.slice(0, META_CHARS), true)}”` : ''}`;
        continue;
      }
      if (f.text) {
        seo[field] = f.text;
        sources[field] = plugin.id;
        refused = undefined;
        kept = plugin;
        if (lost)
          notes.push(`Its ${what} from ${lost.plugin} couldn’t be filled in, so ${plugin.name}’s was kept. It read: “${lost.words}”`);
      }
    }
    if (refused) notes.push(refused);
  }
  // The SEO Framework's “Remove the site title” switch with no title of any plugin's: the post's title alone (#6171).
  const framework = plugins.some((x) => x.id === 'seo-framework');
  if (
    framework &&
    about.title &&
    metaText(meta, '_tsf_title_no_blogname') === '1' &&
    plugins.every((x) => !x.title.some((key) => metaText(meta, key)))
  ) {
    seo.title = about.title;
    sources.title = 'seo-framework';
  }
  notes.push(...xWords(meta, about, seo, plugins));
  let own: URL | undefined;
  try {
    own = ownLink ? new URL(ownLink, siteOrigin ? `${siteOrigin}/` : undefined) : undefined;
  } catch {
    own = undefined;
  }
  let canonicalRefused: string | undefined;
  let canonicalKept: { plugin: (typeof PLUGINS)[number]; url: URL } | undefined;
  for (const plugin of plugins) {
    const raw = firstText(meta, plugin.canonical);
    if (!raw) continue;
    const check = checkCanonicalUrl(raw);
    if (!check.ok || !check.url) {
      if (!canonicalKept)
        canonicalRefused ??= `Its canonical address (${raw.slice(0, 200)}) was left out: ${check.ok ? 'it is empty' : check.message.charAt(0).toLowerCase() + check.message.slice(1).replace(/\.$/, '')}.`;
      continue;
    }
    const url = new URL(check.url);
    if (canonicalKept) {
      // Another plugin naming another address (#2785), however it ends its path or escapes its letters.
      if (!sameAddress(url, canonicalKept.url)) {
        notes.push(
          disagree(
            'canonical address',
            seo.canonical === '' ? 'its page gives its own new address' : `${canonicalKept.plugin.name}’s was kept`
          )
        );
        break;
      }
      continue;
    }
    canonicalRefused = undefined;
    canonicalKept = { plugin, url };
    // Its own old address: the new page tells search engines its new one, putting back any other one it had (#2276).
    if (own && sameAddress(url, own)) {
      seo.canonical = '';
      continue;
    }
    seo.canonical = check.url;
    sources.canonical = plugin.id;
    if (siteOrigin && url.origin === siteOrigin)
      notes.push(
        `Its canonical address (${check.url}) is on the old site: change it in Search & sharing if the new site replaces that address.`
      );
  }
  if (canonicalRefused) notes.push(canonicalRefused);
  const r = robots(meta, only);
  // Listing it said outright too, so an update clears a noindex the post or page has (#2276); and following its links.
  if (r.noindex !== undefined) seo.noindex = r.noindex;
  if (r.nofollow !== undefined) seo.nofollow = r.nofollow;
  if (r.indexConflict)
    notes.push(
      'Its SEO plugins disagree on whether search engines may list it, so it is listed as the site’s other posts are: check Search & sharing.'
    );
  if (r.followConflict)
    notes.push(
      'Its SEO plugins disagree on whether search engines may follow its links, so they are followed as the site’s other posts’ are: check Search & sharing.'
    );
  if (r.unkept.length) notes.push(unkeptNote(r.unkept));
  if (framework) {
    if (frameworkText(meta, 'exclude_local_search') === '1') seo.searchHidden = true;
    notes.push(...frameworkNotes(meta));
  }
  return { ...(Object.keys(seo).length ? { seo } : {}), ...(Object.keys(sources).length ? { sources } : {}), notes };
}

/** A key The SEO Framework saves without a `_`: empty where ACF's reference beside it says the field is the site's own. */
function frameworkText(meta: PostMeta, key: string): string {
  return metaText(meta, `_${key}`).startsWith('field_') ? '' : metaText(meta, key);
}

/**
 * Notes on The SEO Framework's controls that no page here has a setting for (#6171): its redirect, its card type for X,
 * and keeping the page out of archive lists. `redirect` is a plain enough key for anything to have used, so the
 * note names the field and says what that plugin did with it.
 */
function frameworkNotes(meta: PostMeta): string[] {
  const notes: string[] = [];
  const redirect = frameworkText(meta, 'redirect');
  if (/^https?:\/\/\S+$/i.test(redirect))
    notes.push(
      `Its “redirect” field names ${redirect.slice(0, 200)}: The SEO Framework sends visitors there, and the new page doesn’t redirect, so add a redirect if the old one did.`
    );
  if (frameworkText(meta, 'exclude_from_archive') === '1')
    notes.push('The SEO Framework kept it out of archive lists: that setting was left out, so check where it now appears.');
  const card = metaText(meta, '_tsf_twitter_card_type');
  if (card === 'summary' || card === 'summary_large_image')
    notes.push(`The SEO Framework’s card type for X (“${card}”) was left out: pages here choose it by their picture.`);
  return notes;
}

/** The text settings read, each with the name a note gives it. */
const TEXT_FIELDS = [
  ['title', 'search title'],
  ['description', 'search description'],
  ['socialTitle', 'sharing title'],
  ['socialDescription', 'sharing description']
] as const;

/**
 * Notes on the words a plugin read (pluginsRead) gave an item for X alone, where they differ from what every network is given here, each
 * with the words so the author can recover them. Rank Math's are its own only with its “use Facebook data” switch off.
 */
function xWords(meta: PostMeta, about: SeoItem, seo: SourceSeo, plugins: typeof PLUGINS): string[] {
  const notes: string[] = [];
  // With no words carried, the page's are written by the new site, which the plugin's words for X never match.
  const shared = [
    ['xTitle', 'title', seo.socialTitle ?? seo.title],
    ['xDescription', 'description', seo.socialDescription ?? seo.description]
  ] as const;
  for (const [key, what, used] of shared) {
    for (const plugin of plugins) {
      if (plugin.id === 'rank-math' && metaText(meta, 'rank_math_twitter_use_facebook') !== 'off') continue;
      // All in One SEO's X words are its sharing ones while its table says to use them.
      if (plugin.id === 'aioseo' && metaText(meta, AIOSEO_TABLE.xUsesSocial) === '1') continue;
      const raw = firstText(meta, plugin[key]);
      if (!raw) continue;
      const f = fill(raw, plugin, meta, about, false);
      const said = 'text' in f ? f.text : decodeEntities(raw.slice(0, META_CHARS), true);
      if (!said || (used !== undefined && seoText(said) === seoText(used))) continue;
      notes.push(`Its ${what} for X differs, and one sharing ${what} is used for every network. It read: “${said}”`);
      break;
    }
  }
  return notes;
}

/** Each plugin's sharing picture, as the attachment ID it keeps (All in One SEO keeps none) and the address beside it. */
const SOCIAL_FIELDS: ReadonlyArray<[string | null, string, WordpressSeoPlugin]> = [
  ['_yoast_wpseo_opengraph-image-id', '_yoast_wpseo_opengraph-image', 'yoast'],
  ['rank_math_facebook_image_id', 'rank_math_facebook_image', 'rank-math'],
  ['_seopress_social_fb_img_attachment_id', '_seopress_social_fb_img', 'seopress'],
  [null, AIOSEO_TABLE.image, 'aioseo'],
  ['_social_image_id', '_social_image_url', 'seo-framework']
];

/** Every meta key the readers here look at (#3699): what a review keeps of an item's meta between its choices. */
export const SEO_META_KEYS: ReadonlySet<string> = new Set([
  ...PLUGINS.flatMap((p) => [
    ...p.title,
    ...p.description,
    ...p.socialTitle,
    ...p.socialDescription,
    ...p.xTitle,
    ...p.xDescription,
    ...p.canonical
  ]),
  ...PLUGINS.flatMap((p) => (p.bareTitle ? [p.bareTitle] : [])),
  '_genesis_noindex',
  '_genesis_nofollow',
  '_genesis_noarchive',
  'redirect',
  'exclude_local_search',
  'exclude_from_archive',
  '_redirect',
  '_exclude_local_search',
  '_exclude_from_archive',
  '_tsf_twitter_card_type',
  'rank_math_twitter_use_facebook',
  '_yoast_wpseo_primary_category',
  '_seopress_robots_primary_cat',
  '_yoast_wpseo_meta-robots-noindex',
  '_yoast_wpseo_meta-robots-nofollow',
  '_yoast_wpseo_meta-robots-adv',
  'rank_math_robots',
  '_seopress_robots_index',
  '_seopress_robots_follow',
  '_seopress_robots_imageindex',
  '_seopress_robots_archive',
  '_seopress_robots_snippet',
  AIOSEO_TABLE.noindex,
  AIOSEO_TABLE.nofollow,
  AIOSEO_TABLE.noarchive,
  AIOSEO_TABLE.nosnippet,
  AIOSEO_TABLE.noimageindex,
  AIOSEO_TABLE.xUsesSocial,
  ...AIOSEO_META,
  ...SOCIAL_FIELDS.flatMap(([id, url]) => (id ? [id, url] : [url]))
]);

/**
 * The picture each SEO plugin shares an item with, by its `meta`, on social media (#2230), in the order its search settings are read
 * (Yoast SEO, Rank Math, SEOPress, All in One SEO, The SEO Framework): each as the attachment ID the plugin keeps and the address it keeps beside it,
 * either of which may be empty, and the plugin (#5770). A plugin that names neither is left out, and so is every plugin
 * but `only`, the one the site runs, when its backup says (#6161).
 */
export function wordpressSocialImages(
  meta: PostMeta,
  only?: WordpressSeoPlugin
): Array<{ id: string; url: string; plugin: WordpressSeoPlugin }> {
  return SOCIAL_FIELDS.flatMap(([idKey, urlKey, plugin]) => {
    if (only && plugin !== only) return [];
    const id = idKey ? metaText(meta, idKey) : '';
    const url = metaText(meta, urlKey);
    return /^[1-9]\d*$/.test(id) || url ? [{ id: /^[1-9]\d*$/.test(id) ? id : '', url, plugin }] : [];
  });
}
