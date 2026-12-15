/**
 * A post already in the project beside the source's version of it (#5708): what updating it would change, and the
 * paragraphs that differ, for the import's review to show before the author chooses to update it or keep it.
 *
 * The project keeps no copy of what an earlier import brought, so this only ever says that the two differ, never
 * which of them changed: an edit made here and a change made at the source look the same.
 */
import type { PostImportComparison, PostImportDifference } from '@shared/api';
import type {
  AssetRecord,
  CollectionFieldSchema,
  EntryDoc,
  LinkValue,
  PageSeo,
  ProjectState,
  RichBlock,
  RichSpan,
  RichText
} from '@shared/types';
import {
  cleanBlocks,
  cleanSpans,
  isImageBlock,
  isListBlock,
  isRuleBlock,
  isTableBlock,
  isTextBlock,
  richTextToPlain,
  spanRuns,
  withListStarts
} from '@shared/richtext';
import { findEntry } from '@shared/collections';
import { describeLink } from '@shared/find-content';
import { clipAtWord } from '@shared/clip-text';
import type { SourceMedia } from './source';
import type { PlannedPost, PostImportPlan } from './plan';
import { fileFallback } from './notes';
import { LIST_CELL } from './custom-fields';

/** What a comparison reads besides the two posts: the source's pictures and files, the library, and term names. */
export interface CompareContext {
  media: (key: string) => SourceMedia | undefined;
  assets: Readonly<Record<string, AssetRecord>>;
  termLabel: (taxonomy: string, id: string) => string;
  /** A grouping's name, for one a WordPress site's own taxonomy fills (#6153). */
  groupingLabel: (taxonomy: string) => string;
  /** A custom field by name, as the collection or the review names it, for the values a comparison shows (#6226). */
  field: (name: string) => { label: string; schema?: CollectionFieldSchema };
  /** A link a custom field holds, in words. */
  linkSaid: (link: LinkValue) => string;
}

/**
 * How a comparison names the custom fields of plan `plan`'s collection and the links they hold (#6226): by the field's
 * label in the collection, else the review's; a link to an entry or a page by its title, the project's or the one the
 * import gives it, with what follows its address and whether it opens in a new tab, so two links that differ never read
 * the same.
 */
export function fieldWords(
  state: ProjectState,
  plan: Pick<PostImportPlan, 'collection' | 'customFields' | 'posts' | 'pages'>
): Pick<CompareContext, 'field' | 'linkSaid'> {
  const own = state.collections?.[plan.collection.id]?.settings.fields ?? {};
  const offers = new Map((plan.customFields?.offers ?? []).map((o) => [o.name, o.label]));
  const titles = new Map(plan.posts.map((p) => [p.entryId, p.title]));
  const pages = new Map((plan.pages ?? []).map((p) => [p.pageId, p]));
  return {
    field: (name) => {
      const schema = Object.hasOwn(own, name) ? own[name] : undefined;
      return { label: schema?.label || offers.get(name) || name, ...(schema ? { schema } : {}) };
    },
    linkSaid: (l) => {
      const made = l.type === 'page' && !Object.hasOwn(state.pages ?? {}, l.target) ? pages.get(l.target) : undefined;
      const to =
        l.type === 'entry'
          ? `${findEntry(state, l.target)?.entry.title ?? titles.get(l.target) ?? l.target}${l.anchor ? ` #${l.anchor}` : ''}`
          : made
            ? `${made.title} (${made.route}${l.anchor ? `#${l.anchor}` : ''})`
            : l.type === 'collection' && l.authorId
              ? `An author’s archive in ${describeLink(state, l)}`
              : describeLink(state, l);
      const query = (l.type === 'entry' || l.type === 'page') && l.query ? ` ${l.query}` : '';
      return `${to}${query}${l.newTab ? ', in a new tab' : ''}`;
    }
  };
}

/** Whether an entry holds a value in a custom field (#6307): one left out, or an empty list or text, shows nothing. */
export const heldValue = (v: unknown): boolean => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);

/** What kind of value a field holds, said where two values of different kinds would otherwise read the same. */
const kindSaid = (v: unknown) =>
  typeof v === 'string' ? 'text' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'yes or no' : 'link';

/**
 * A custom field's value as a comparison shows it (#6226), each kind of nothing told apart: none at all is '' (the
 * review's "None"), and empty text `blank`; a number as it is, zero included, and a yes-or-no field as Yes or No.
 */
function valueShown(v: unknown, f: { schema?: CollectionFieldSchema }, linkSaid: (l: LinkValue) => string): { text: string; blank?: true } {
  if (v === undefined || v === null) return { text: '' };
  // A list's rows (#6204), in order, each by its first cell as that cell's field shows it (#6307).
  if (Array.isArray(v)) {
    const cells = f.schema?.type === 'list' ? Object.entries(f.schema.fields) : [];
    const [name, cell] = cells.length ? cells[0] : [LIST_CELL, undefined];
    const schema = cell ? { schema: cell as CollectionFieldSchema } : {};
    return {
      text: v
        .map(
          (r) =>
            valueShown(
              r && typeof r === 'object' && Object.hasOwn(r, name) ? (r as Record<string, unknown>)[name] : undefined,
              schema,
              linkSaid
            ).text
        )
        .filter(Boolean)
        // Each row quoted when one holds a comma, so rows that differ never read the same.
        .map((r, _, all) => (all.some((x) => x.includes(',')) ? `“${r}”` : r))
        .join(', ')
    };
  }
  if (typeof v === 'string') {
    if (!v.trim()) return { text: '', blank: true };
    const options = f.schema && 'options' in f.schema && Array.isArray(f.schema.options) ? f.schema.options : [];
    return {
      text:
        ((options as Array<{ value: unknown; label?: unknown }>).find((o) => o.value === v && typeof o.label === 'string')
          ?.label as string) ?? v
    };
  }
  if (typeof v === 'number') return { text: String(v) };
  if (typeof v === 'boolean') return { text: v ? 'Yes' : 'No' };
  if (typeof v === 'object' && typeof (v as LinkValue).type === 'string' && typeof (v as LinkValue).target === 'string')
    return { text: linkSaid(v as LinkValue) };
  return { text: JSON.stringify(v) };
}

/**
 * How much of a post's differing text a comparison carries: `chars` on each side in all, each paragraph at most
 * `paragraph` characters. The review's own carries a few pages of each post that differs; the rest is asked for.
 */
export interface CompareLimit {
  chars: number;
  paragraph: number;
}
export const REVIEW_COMPARE_LIMIT: CompareLimit = { chars: 12_000, paragraph: 2_000 };
/** Once a review has carried this many characters of comparisons, each post after carries only its first lines. */
export const REVIEW_COMPARE_BUDGET = 1_000_000;
export const BRIEF_COMPARE_LIMIT: CompareLimit = { chars: 600, paragraph: 300 };
export const WHOLE_COMPARE_LIMIT: CompareLimit = { chars: Number.POSITIVE_INFINITY, paragraph: Number.POSITIVE_INFINITY };

/** How many characters a comparison carries, for the review's budget. */
export const comparisonSize = (c: PostImportComparison) =>
  c.fields.reduce((n, f) => n + f.label.length + f.here.length + f.incoming.length, 0) +
  c.runs.reduce((n, r) => n + [...r.here, ...r.incoming].reduce((m, t) => m + t.length, 0), 0);

/** The order differences are named in, as the review lists them. */
const ORDER: readonly PostImportDifference[] = [
  'title',
  'text',
  'excerpt',
  'date',
  'status',
  'categories',
  'tags',
  'groupings',
  'pictures',
  'byline',
  'fields',
  'search',
  'addresses'
];

/**
 * A stamp says how big the file was when the review found it: a file's (`dev:ino:size:mtime`, files.ts) or a member's
 * of a ZIP file or a backup (`offset:size:crc`, pictures.ts). Undefined for any other.
 */
export function stampedSize(stamp: string | undefined): number | undefined {
  const parts = stamp?.split(':') ?? [];
  const at = parts.length === 4 ? parts[2] : parts.length === 3 ? parts[1] : undefined;
  return at !== undefined && /^\d{1,15}$/.test(at) ? Number(at) : undefined;
}

const fileName = (path: string) => (path.split(/[\\/]/).pop() ?? '').slice(0, 255).toLowerCase();
/** An SVG drawing is rebuilt on the way in, and a HEIC photo or a TIFF image converted: the library's copy is never the source's size. */
const reshaped = (name: string) => /\.(svg|heic|heif|tiff?)$/i.test(name);

/**
 * Which picture or file each side names, so the same one reads as the same whatever key or ID it has: its file's name,
 * as the library keeps the name it was added under (AssetRecord.originalName), and its size where the library stores
 * it as it is, so a picture replaced in Assets under the same name still differs. A library file with no such name
 * (one chosen by hand) is never the same as the source's.
 */
function pictures(ctx: CompareContext, sized: boolean) {
  return {
    incoming: (key: string): string | null => {
      const m = ctx.media(key);
      if (!m?.path) return null;
      const name = fileName(m.path);
      const size = sized && !reshaped(name) ? stampedSize(m.stamp) : undefined;
      return size === undefined ? name : `${name}\n${size}`;
    },
    here: (id: string): string => {
      const a = Object.hasOwn(ctx.assets, id) ? ctx.assets[id] : undefined;
      if (!a?.originalName) return `\0${id}`;
      const name = fileName(a.originalName);
      return sized && !reshaped(name) ? `${name}\n${a.bytes}` : name;
    }
  };
}

/** A link's options as a key, in one order, leaving out `omit` and those that say nothing (absent or off). */
const optionsKey = (l: LinkValue, omit: readonly string[] = []) => {
  const o = l as unknown as Record<string, unknown>;
  return JSON.stringify(
    Object.keys(o)
      .filter((k) => !omit.includes(k) && o[k] !== undefined && o[k] !== false)
      .sort()
      .map((k) => [k, o[k]])
  );
};

/**
 * A link to a file as each side has it (see pictures), as a key, or the link a file the update can't bring leaves in its
 * place. The update writes a file's link as the file alone (planOperations), so any option the project's has, a new
 * tab or click counting, is one it would take away.
 */
type FileLink = (l: LinkValue) => LinkValue | string;

/** A link as a key, with its options in one order: a link to a file by which file it is. */
function linkKey(l: LinkValue | undefined, file: FileLink): string {
  if (!l) return '';
  if (l.type === 'document') {
    const to = file(l);
    if (typeof to === 'string') return to;
    l = to;
  }
  return optionsKey(l);
}

/** A run of words as a key: what HTML collapses collapsed, neighbours of the same kind merged, each with its marks and link. */
function runKey(spans: RichSpan[], file: FileLink, exact = false): string {
  const runs = exact ? spans : cleanSpans(spans);
  const out = runs.map((s) => `${s.strong ? 'b' : ''}${s.em ? 'i' : ''}${s.code ? 'c' : ''}\u0002${linkKey(s.link, file)}\u0002${s.text}`);
  return exact ? out.join('\u0001') : out.join('\u0001').trim();
}

/** A block as a key two equal blocks share, or null for a picture the update leaves out (one not found). */
function blockKey(b: RichBlock, picture: (id: string) => string | null, file: FileLink): string | null {
  if (isImageBlock(b)) {
    const id = picture(b.assetId);
    return id === null ? null : `image\n${id}\n${b.alt}\n${b.caption ?? ''}\n${b.decorative ? 1 : 0}`;
  }
  if (isListBlock(b)) return `${b.type}\n${b.depth ?? 0}\n${b.start ?? ''}\n${b.items.map((i) => runKey(i, file)).join('\u0003')}`;
  if (isTableBlock(b)) return `table\n${b.head ? 1 : 0}\n${b.rows.map((r) => r.map((c) => runKey(c, file)).join('\u0004')).join('\u0003')}`;
  if (isTextBlock(b)) return `${b.type}\n${b.lang ?? ''}\n${runKey(b.spans, file, b.type === 'pre')}`;
  return isRuleBlock(b) ? 'hr' : JSON.stringify(b);
}

/** A block as the review shows it, and whether it was cut short: its words, a picture by its file and its words. */
function blockShown(b: RichBlock, pictureName: (id: string) => string, max: number): { text: string; cut: boolean } {
  const said = isImageBlock(b) ? b.caption || (b.decorative ? '' : b.alt) : '';
  const words = isImageBlock(b)
    ? said
      ? `Picture: ${said} (${pictureName(b.assetId)})`
      : `Picture: ${pictureName(b.assetId)}`
    : isRuleBlock(b)
      ? 'A dividing line'
      : richTextToPlain([b]);
  return words.length <= max ? { text: words, cut: false } : { text: clipAtWord(words, max).text, cut: true };
}

/**
 * The runs where `a` and `b` differ, each as [start, end) in `a` and in `b`: what they begin and end with alike is set
 * aside, and what is left matched paragraph by paragraph (their longest common run) while that is a small enough
 * table; past that, all of what is left is one run.
 */
export function differingRuns(a: readonly string[], b: readonly string[]): Array<[number, number, number, number]> {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (!n && !m) return [];
  if (!n || !m || n * m > 40_000) return [[start, endA, start, endB]];
  // The longest common run of what is left, from its end: lcs[i][j] for a[start+i..] and b[start+j..].
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i * w + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
  const out: Array<[number, number, number, number]> = [];
  let i = 0;
  let j = 0;
  let open: [number, number] | null = null;
  const close = () => {
    if (open) out.push([start + open[0], start + i, start + open[1], start + j]);
    open = null;
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      close();
      i++;
      j++;
    } else {
      open ??= [i, j];
      if (j >= m || (i < n && lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) i++;
      else j++;
    }
  }
  close();
  return out;
}

/** A grouping's name (#6153), as `plan` makes it or the collection it imports into has it. */
export const groupingName =
  (plan: PostImportPlan, state: ProjectState) =>
  (tax: string): string =>
    plan.taxonomies?.[tax]?.label ??
    (Object.hasOwn(state.collections, plan.collection.id)
      ? state.collections[plan.collection.id].settings.taxonomies?.[tax]?.label
      : undefined) ??
    tax;

/** The same terms in the same order: the order is what the post's page lists them in. */
const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/**
 * A comparison being made within `limit`: each short value that differs (`field`), the text's runs that differ
 * (`text`), and at the end (`done`) what differs and the two side by side. `pictureKeys` are the source's pictures the
 * update brings, which say whether sizes are weighed (see pictures).
 */
function comparison(ctx: CompareContext, limit: CompareLimit, pictureKeys: readonly string[]) {
  const differs = new Set<PostImportDifference>();
  const fields: PostImportComparison['fields'] = [];
  // Whether anything shown was cut short, so the rest is offered.
  let cut = false;
  const clip = (text: string) => {
    if (text.length <= limit.paragraph) return text;
    cut = true;
    return clipAtWord(text, limit.paragraph).text;
  };
  const field = (kind: PostImportDifference, label: string, here: string, incoming: string) => {
    differs.add(kind);
    fields.push({ label, here: clip(here), incoming: clip(incoming) });
  };
  // Sizes only where the source's stamps all say them, so one side never weighs what the other can't.
  const sized = pictureKeys.every((k) => {
    const m = ctx.media(k);
    return !m?.path || reshaped(fileName(m.path)) || stampedSize(m.stamp) !== undefined;
  });
  const pic = pictures(ctx, sized);
  const shownName = (id: string, side: 'here' | 'incoming') => {
    if (side === 'incoming') return ctx.media(id)?.path?.split(/[\\/]/).pop() ?? id;
    const a = Object.hasOwn(ctx.assets, id) ? ctx.assets[id] : undefined;
    return a?.originalName ?? a?.name ?? id;
  };
  const runs: PostImportComparison['runs'] = [];
  let more = 0;
  let room = { here: limit.chars, incoming: limit.chars };
  // The text, as planOperations writes it: a picture not found is left out, a file link brought keeps whether it opens
  // and where in the file (#6192), and one not brought goes where it went before, keeping its place and its new tab.
  const text = (wasBlocks: RichText, toBlocks: RichText) => {
    const fileHere: FileLink = (l) => `document\n${pic.here(l.target)}\n${optionsKey(l, ['type', 'target'])}`;
    const fileIncoming: FileLink = (l) => {
      const named = pic.incoming(l.target);
      // A download opens no tab of its own: the project keeps none (see normalizeLink).
      if (named !== null) return `document\n${named}\n${optionsKey(l, l.open ? ['type', 'target'] : ['type', 'target', 'newTab'])}`;
      return fileFallback(l, ctx.media(l.target)?.fallback);
    };
    const canon = (blocks: RichText) => cleanBlocks(withListStarts(blocks));
    const side = (blocks: RichText, picture: (id: string) => string | null, file: FileLink) =>
      canon(blocks).flatMap((b) => {
        const k = blockKey(b, picture, file);
        return k === null ? [] : [{ b, k }];
      });
    const here = side(wasBlocks, pic.here, fileHere);
    const incoming = side(toBlocks, pic.incoming, fileIncoming);
    for (const [a0, a1, b0, b1] of differingRuns(
      here.map((x) => x.k),
      incoming.map((x) => x.k)
    )) {
      const changed = [...here.slice(a0, a1), ...incoming.slice(b0, b1)];
      differs.add(changed.some((x) => !isImageBlock(x.b)) ? 'text' : 'pictures');
      const take = (blocks: Array<{ b: RichBlock }>, which: 'here' | 'incoming') => {
        const out: string[] = [];
        for (const { b } of blocks) {
          if (room[which] <= 0) {
            more++;
            continue;
          }
          const shown = blockShown(b, (id) => shownName(id, which), Math.min(limit.paragraph, room[which]));
          if (shown.cut) cut = true;
          room = { ...room, [which]: room[which] - shown.text.length };
          out.push(shown.text);
        }
        return out;
      };
      const h = take(here.slice(a0, a1), 'here');
      const n = take(incoming.slice(b0, b1), 'incoming');
      if (!h.length && !n.length) continue;
      const words = (blocks: Array<{ b: RichBlock }>) =>
        richTextToPlain(blocks.map((x) => x.b))
          .replace(/\s+/g, ' ')
          .trim();
      // The same words, and no picture among them: only formatting or links differ.
      const same =
        !changed.some((x) => isImageBlock(x.b)) && a1 - a0 === b1 - b0 && words(here.slice(a0, a1)) === words(incoming.slice(b0, b1));
      runs.push({ here: h, incoming: n, ...(same ? { same: true as const } : {}) });
    }
  };
  const done = (custom?: {
    same: number;
    left: number;
    more: number;
  }): { differs: PostImportDifference[]; compare?: PostImportComparison } => ({
    differs: ORDER.filter((d) => differs.has(d)),
    ...(fields.length || runs.length || more || custom?.more
      ? {
          compare: {
            fields,
            runs,
            ...(more ? { more } : {}),
            ...(cut ? { cut: true as const } : {}),
            ...(custom && differs.has('fields')
              ? { customFields: { same: custom.same, left: custom.left, ...(custom.more ? { more: custom.more } : {}) } }
              : {})
          }
        }
      : {})
  });
  return { differs, field, fields, clip, pic, shownName, text, done };
}

/**
 * What updating entry `was` with planned post `p` would change of it, and the two side by side within `limit`, as
 * planOperations updates an entry: the title, text, excerpt, dates the source gives, whether it is published, its
 * categories and tags, featured and sharing pictures, byline (unless the post keeps its own), the custom fields it
 * brings, and the search settings the source gives. The old addresses updating keeps working are the review's to add.
 */
export function comparePost(
  was: EntryDoc,
  p: PlannedPost,
  ctx: CompareContext,
  limit: CompareLimit = REVIEW_COMPARE_LIMIT
): { differs: PostImportDifference[]; compare?: PostImportComparison } {
  const c = comparison(ctx, limit, [
    ...p.body.flatMap((b) => (isImageBlock(b) ? [b.assetId] : [])),
    ...(p.featured ? [p.featured] : []),
    ...(p.socialImage ? [p.socialImage] : [])
  ]);
  const { differs, field, fields, clip, pic, shownName } = c;
  if (p.title !== was.title) field('title', 'Title', was.title, p.title);
  c.text(was.body ?? [], p.body);
  if ((p.excerpt ?? '') !== (was.excerpt ?? '')) field('excerpt', 'Excerpt', was.excerpt ?? '', p.excerpt ?? '');
  // A date the source gives, and the day it says it was last revised.
  if (!p.dateAssigned && p.date !== was.publishedAt) field('date', 'Date', was.publishedAt, p.date);
  if (p.updatedAt && p.updatedAt !== was.updatedAt) field('date', 'Last updated', was.updatedAt ?? '', p.updatedAt);
  if (p.draft !== was.draft) differs.add('status');
  for (const [tax, label] of [
    ['categories', 'Categories'],
    ['tags', 'Tags']
  ] as const) {
    const to = p.terms[tax];
    if (to === undefined || sameList(to, was.terms?.[tax])) continue;
    const named = (ids: readonly string[]) => ids.map((id) => ctx.termLabel(tax, id)).join(', ');
    field(tax, label, named(was.terms?.[tax] ?? []), named(to));
  }
  // And each other grouping the update fills, by its own name (#6153).
  for (const [tax, to] of Object.entries(p.terms)) {
    if (tax === 'categories' || tax === 'tags' || to === undefined || sameList(to, was.terms?.[tax])) continue;
    const named = (ids: readonly string[]) => ids.map((id) => ctx.termLabel(tax, id)).join(', ');
    field('groupings', ctx.groupingLabel(tax), named(was.terms?.[tax] ?? []), named(to));
  }
  // The featured picture the source brings, with its description; none takes the entry's away, unless it was not found.
  if (p.featured) {
    if (pic.incoming(p.featured) !== (was.featuredImage ? pic.here(was.featuredImage) : null))
      field(
        'pictures',
        'Featured picture',
        was.featuredImage ? shownName(was.featuredImage, 'here') : '',
        shownName(p.featured, 'incoming')
      );
    else if ((p.featuredAlt ?? '') !== (was.featuredImageAlt ?? ''))
      field('pictures', 'Featured picture’s description', was.featuredImageAlt ?? '', p.featuredAlt ?? '');
  } else if (!p.keepFeatured && was.featuredImage) field('pictures', 'Featured picture', shownName(was.featuredImage, 'here'), '');
  if (p.socialImage && pic.incoming(p.socialImage) !== (was.seo?.socialImage ? pic.here(was.seo.socialImage) : null))
    differs.add('pictures');
  if (!p.existing?.keepCredits && JSON.stringify(p.credits ?? []) !== JSON.stringify(was.authors ?? [])) differs.add('byline');
  // Each custom field the update writes that differs, by its label, with its value on each side (#6226); those that
  // match, and those of the entry's own the update leaves as they are, only counted.
  // Past the comparison's room, the rest are only counted (`more`), for the whole comparison to show.
  let fieldsSame = 0;
  let fieldsMore = 0;
  let fieldRoom = limit.chars;
  for (const [k, v] of Object.entries(p.values ?? {})) {
    const before = was.values && Object.hasOwn(was.values, k) ? was.values[k] : undefined;
    // A value taken away (#6307) from an entry that holds none changes nothing.
    if (JSON.stringify(v) === JSON.stringify(before) || (v === null && !heldValue(before))) {
      fieldsSame++;
      continue;
    }
    differs.add('fields');
    if (fieldRoom <= 0) {
      fieldsMore++;
      continue;
    }
    const f = ctx.field(k);
    const h = valueShown(before, f, ctx.linkSaid);
    const n = valueShown(v, f, ctx.linkSaid);
    let here = clip(h.text);
    let incoming = clip(n.text);
    // A value changed to another kind that reads the same as shown (a field converted, #6144) says which kind each is.
    if (here && here === incoming && typeof before !== typeof v) {
      here = `${here} (${kindSaid(before)})`;
      incoming = `${incoming} (${kindSaid(v)})`;
    }
    fieldRoom -= f.label.length + here.length + incoming.length;
    fields.push({
      label: f.label,
      here,
      incoming,
      ...(h.blank || n.blank
        ? { blank: { ...(h.blank ? { here: true as const } : {}), ...(n.blank ? { incoming: true as const } : {}) } }
        : {})
    });
  }
  const fieldsLeft = differs.has('fields')
    ? Object.entries(was.values ?? {}).filter(([k, v]) => v !== undefined && v !== null && !Object.hasOwn(p.values ?? {}, k)).length
    : 0;
  // The search settings the source gives, as seoFields puts them over the entry's own.
  const seo = p.seo;
  if (
    seo &&
    ((seo.title !== undefined && (seo.title || undefined) !== was.seo?.title) ||
      (!!seo.description && seo.description !== was.seo?.description) ||
      (seo.canonical !== undefined && (seo.canonical || undefined) !== was.seo?.canonical) ||
      (seo.noindex !== undefined && !!seo.noindex !== !!was.seo?.noindex))
  )
    differs.add('search');
  return c.done({ same: fieldsSame, left: fieldsLeft, more: fieldsMore });
}

/**
 * A page already here (#6213) as updating it would leave it (`to`) or as it is (`was`): its title, whether it is a
 * draft, its search settings (those updating writes: `to`'s, as seoFields puts them over the page's own) and the text
 * of the sections the import made, each section's heading first.
 */
export interface PageSide {
  title: string;
  /**
   * How its text sections fall between the import's galleries (comparePageHere): a different split is a change to its
   * text whatever the words are, since updating removes or adds sections to match.
   */
  shape?: string;
  /** The heading of the introduction updating writes over: the one showing the page's title (#5977), when it has one. */
  heading?: string;
  draft: boolean;
  seo?: Partial<Pick<PageSeo, 'title' | 'description' | 'socialTitle' | 'socialDescription' | 'canonical' | 'noindex' | 'nofollow'>>;
  text: RichText;
}

/**
 * What updating a page already here would change of it (#6213), and the two side by side within `limit`, as
 * planOperations updates a page: its title, whether it is published, its search settings and the text of the sections
 * the import made. Sections the author added, and the galleries, stay as they are, so they are never compared.
 */
export function comparePage(
  was: PageSide,
  to: PageSide,
  ctx: CompareContext,
  limit: CompareLimit = REVIEW_COMPARE_LIMIT
): { differs: PostImportDifference[]; compare?: PostImportComparison } {
  const c = comparison(
    ctx,
    limit,
    to.text.flatMap((b) => (isImageBlock(b) ? [b.assetId] : []))
  );
  if (to.title !== was.title) c.field('title', 'Title', was.title, to.title);
  // Its introduction's heading, where it says more than the title already does: a longer heading the title was cut from.
  if (
    was.heading !== undefined &&
    to.heading !== undefined &&
    was.heading !== to.heading &&
    !(was.heading === was.title && to.heading === to.title)
  )
    c.field('title', 'Heading', was.heading, to.heading);
  c.text(was.text, to.text);
  if (was.shape !== to.shape) c.differs.add('text');
  if (to.draft !== was.draft) c.differs.add('status');
  const seo = to.seo;
  const here = was.seo ?? {};
  if (
    seo &&
    ((seo.title !== undefined && (seo.title || undefined) !== (here.title || undefined)) ||
      (!!seo.description && seo.description !== here.description) ||
      (!!seo.socialTitle && seo.socialTitle !== here.socialTitle) ||
      (!!seo.socialDescription && seo.socialDescription !== here.socialDescription) ||
      (seo.canonical !== undefined && (seo.canonical || undefined) !== (here.canonical || undefined)) ||
      (seo.noindex !== undefined && !!seo.noindex !== !!here.noindex) ||
      (seo.nofollow !== undefined && !!seo.nofollow !== !!here.nofollow))
  )
    c.differs.add('search');
  return c.done();
}

/** The old addresses a post already here keeps working once it is updated, which the review counts among what differs. */
export const addressDifference = (p: PlannedPost): PostImportDifference[] =>
  p.existing && !p.existing.unread && (!!p.redirectFrom || !!p.addressRedirects?.length) ? ['addresses'] : [];

/** The archives here a post's text links to, as archiveLife names them: a term's, or an author's (#4339). */
const linkedArchives = (p: PlannedPost): string[] => {
  const archive = (l: LinkValue | undefined) =>
    l?.type !== 'collection' ? [] : l.term ? [`${l.term.taxonomy}\n${l.term.id}`] : l.authorId ? [`@author\n${l.authorId}`] : [];
  return [
    ...p.body.flatMap((b) => spanRuns(b).flatMap((run) => run.flatMap((sp) => archive(sp.link)))),
    // A link field's too, which the choice sends to the index the same way (#6136, #6226).
    ...Object.values(p.values ?? {}).flatMap((v) => (v && typeof v === 'object' ? archive(v as LinkValue) : []))
  ];
};

/**
 * The posts already here whose text or link fields, as read, link to an archive here that is there or not by which posts already here
 * are kept (#5708): the only ones any choice of posts to keep writes otherwise than updating them all. An archive a new
 * post or an entry no update touches has there, or that one post's update has there however it goes, is there whatever
 * is kept; one nothing would have there never is.
 */
export function choiceDependent(plan: PostImportPlan): Set<string> {
  const updatable = new Set(plan.posts.flatMap((p) => (p.existing && !p.existing.unread ? [p.entryId] : [])));
  // Each archive decided once, however many posts link to it.
  const decided = new Map<string, boolean>();
  const depends = (key: string) => {
    const known = decided.get(key);
    if (known !== undefined) return known;
    const life = plan.archiveLife?.[key];
    const filed = life?.filed ?? [];
    const updating = new Set(life?.updating ?? []);
    const answer =
      !!life && !life.fresh && !filed.some((id) => !updatable.has(id) || updating.has(id)) && (filed.length > 0 || updating.size > 0);
    decided.set(key, answer);
    return answer;
  };
  return new Set(plan.posts.flatMap((p) => (p.existing && !p.existing.unread && linkedArchives(p).some(depends) ? [p.entryId] : [])));
}

/**
 * The posts already here that `chosen` (the review's plan with some kept as they are, selectPlan) writes otherwise than
 * `updateAll` (selectPlan's choice to update them all) does (#5708), each with what updating it changes under this
 * choice: keeping a post can leave an archive here with no published post, so another post's link to it goes to the
 * collection's index instead. Only the posts of `only` are looked at (choiceDependent's, as the caller has them), and
 * only those whose text or fields the choice writes otherwise are compared again, with the review's pictures (`reviewed`) and
 * the project as it is.
 */
export function compareChosen(
  chosen: PostImportPlan,
  updateAll: PostImportPlan,
  reviewed: PostImportPlan,
  state: ProjectState,
  only: ReadonlySet<string>
): Array<{ key: string; differs: PostImportDifference[]; compare?: PostImportComparison }> {
  const media = new Map(reviewed.media.map((m) => [m.key, m]));
  const ctx: CompareContext = {
    media: (k) => media.get(k),
    assets: state.assets.assets,
    termLabel: (tax, id) => reviewed.termLabels[tax]?.[id] ?? id,
    groupingLabel: groupingName(reviewed, state),
    ...fieldWords(state, reviewed)
  };
  const read = new Map(reviewed.posts.map((p) => [p.entryId, p]));
  const all = new Map(updateAll.posts.map((p) => [p.entryId, p]));
  const out: Array<{ key: string; differs: PostImportDifference[]; compare?: PostImportComparison }> = [];
  let carried = 0;
  for (const p of chosen.posts) {
    const was = read.get(p.entryId);
    if (!only.has(p.entryId) || !p.existing || p.existing.unread || !was) continue;
    // Written the same as when they are all updated: the review says what that changes already.
    const whole = all.get(p.entryId);
    if (
      (p.body === whole?.body || JSON.stringify(p.body) === JSON.stringify(whole?.body)) &&
      (p.values === whole?.values || JSON.stringify(p.values) === JSON.stringify(whole?.values))
    )
      continue;
    const entry = findEntry(state, p.entryId)?.entry;
    if (!entry) continue;
    const next = comparePost(entry, p, ctx, carried < REVIEW_COMPARE_BUDGET ? REVIEW_COMPARE_LIMIT : BRIEF_COMPARE_LIMIT);
    if (next.compare) carried += comparisonSize(next.compare);
    out.push({ key: p.entryId, differs: [...next.differs, ...addressDifference(p)], ...(next.compare ? { compare: next.compare } : {}) });
  }
  return out;
}
