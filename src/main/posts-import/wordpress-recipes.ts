/**
 * WP Recipe Maker's recipes in a WordPress import (#6224). The plugin keeps each recipe as an item of its own
 * (`wprm_recipe`) and leaves in its post's text only a plain copy of it, between `<!--WPRM Recipe {id}-->` and
 * `<!--End WPRM Recipe-->`: its name, summary, equipment, ingredients, steps and notes, never what it serves or how long
 * it takes, which only the recipe's own meta holds. The reader writes those beside each copy's ingredients, from the
 * recipe the copy names, so a post keeps them without the recipe's type being brought; and names each copy whose recipe
 * the export leaves out, for the author to add them.
 */
import { htmlToPlain } from '@shared/html-reader';
import type { PostMeta } from './wordpress-meta';

/** WP Recipe Maker's post type for a recipe. */
export const RECIPE_TYPE = 'wprm_recipe';

/** The meta keys of a recipe the reader reads: a dump and a review keep them (wordpress-dump.ts, keptItem). */
export const RECIPE_META_KEYS: readonly string[] = [
  'wprm_servings',
  'wprm_servings_unit',
  'wprm_prep_time',
  'wprm_cook_time',
  'wprm_custom_time',
  'wprm_custom_time_label',
  'wprm_total_time'
];

/**
 * What a recipe's card shows of it apart from its copy: each with the label the card gives it, its words, and whether it
 * is what the recipe serves or a time it takes.
 */
export type RecipeFact = { label: string; text: string; kind: 'servings' | 'time' };

/** The longest servings, unit and time label written. */
const FACT_CHARS = 60;

/** A meta value as plain text on one line, at most `max` characters, marked where it was cut: empty when it has none. */
function plain(meta: PostMeta, key: string, max: number): string {
  const value = meta.get(key)?.trim() ?? '';
  if (!value) return '';
  const chars = [
    ...htmlToPlain(value.slice(0, max * 4))
      .replace(/\s+/g, ' ')
      .trim()
  ];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : chars.join('');
}

/** A count of something, one or many: `1 hour`, `2 hours`. */
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A time the plugin keeps in minutes, in words (`1 hour 30 minutes`): empty for none, or one it can't be. */
export function recipeTime(value: string | undefined): string {
  const raw = value?.trim() ?? '';
  if (!/^\d{1,7}(\.\d+)?$/.test(raw)) return '';
  const minutes = Math.round(Number(raw));
  if (!minutes) return '';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return [days && count(days, 'day'), hours && count(hours, 'hour'), rest && count(rest, 'minute')].filter(Boolean).join(' ');
}

/**
 * What a recipe of WP Recipe Maker serves and how long it takes, as its card shows them, in the card's order: none for
 * a recipe that says neither. Null for an item that is no recipe.
 */
export function recipeFacts(type: string, meta: PostMeta): RecipeFact[] | null {
  if (type !== RECIPE_TYPE) return null;
  const facts: RecipeFact[] = [];
  const servings = plain(meta, 'wprm_servings', FACT_CHARS);
  // The plugin keeps 0 for a recipe that names no servings.
  if (servings && !/^0+([.,]0+)?$/.test(servings)) {
    const unit = plain(meta, 'wprm_servings_unit', FACT_CHARS);
    facts.push({ label: 'Servings', text: unit ? `${servings} ${unit}` : servings, kind: 'servings' });
  }
  const time = (key: string, label: string) => {
    const text = recipeTime(meta.get(key));
    if (text) facts.push({ label, text, kind: 'time' });
  };
  time('wprm_prep_time', 'Prep time');
  time('wprm_cook_time', 'Cook time');
  time('wprm_custom_time', plain(meta, 'wprm_custom_time_label', FACT_CHARS) || 'Other time');
  time('wprm_total_time', 'Total time');
  return facts;
}

/** Text as HTML in a post's text: never markup, nor a shortcode its reader would read (its brackets as entities). */
const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\[/g, '&#91;').replace(/\]/g, '&#93;');

/** A copy's opening marker, which names its recipe, or its closing one. */
const MARKER = /<!--\s*(End\s+)?WPRM Recipe\b(?:\s+(\d{1,20}))?\s*-->/gi;
/**
 * A tag of the parts of a copy its card showed the facts before, by its class attribute (never another attribute that
 * ends in `class`): its equipment, ingredients, steps or notes.
 */
const PART_TAG = /(?:^|\s)class\s*=\s*(?:"[^"]*|'[^']*|[^\s"'>]*)\bwprm-fallback-recipe-(?:equipment|ingredients|instructions|notes)\b/i;
/** A copy's own container, which a copy holds one of: a second is another copy's, whose opening marker is lost. */
const CONTAINER = /\bwprm-fallback-recipe(?![\w-])/gi;
/**
 * The mark that follows the facts written into a copy, by the copy's place in its text: two private-use characters
 * around its number's digits, written as private-use characters too, none of them one the HTML reader uses itself.
 * What the item brings is read for them (withoutRecipeMarks), which says whose facts it shows and takes them out. A
 * text that holds any of them already is never marked: its own could pass for one.
 */
const MARK = '';
const mark = (n: number) => `${MARK}${[...String(n)].map((d) => String.fromCharCode(0xf8e1 + Number(d))).join('')}${MARK}`;
const MARKS = /([-]{1,6})/g;
const MARK_CHARS = /[-]/;

/**
 * `value` (an item's text as read, its widgets) without the marks the facts written carry, each mark found in words it
 * shows (a span's `text`, never an address or a description) added to `seen` by its copy's place.
 */
export function withoutRecipeMarks<T>(value: T, seen: Set<number>, shown = false): T {
  if (typeof value === 'string') {
    if (!value.includes(MARK)) return value;
    return value.replace(MARKS, (_m, digits: string) => {
      if (shown) seen.add(Number([...digits].map((d) => d.charCodeAt(0) - 0xf8e1).join('')));
      return '';
    }) as T;
  }
  if (Array.isArray(value)) return value.map((v) => withoutRecipeMarks(v, seen)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutRecipeMarks(v, seen, k === 'text')])) as T;
  return value;
}

/** The longest name a note gives a copy. */
const NAME_CHARS = 200;

/** Facts joined in words: `a`, `a and b`, `a, b and c`. */
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/**
 * Where in a copy its card showed the facts: at the tag of the first of its parts, else at its end. Its tags are read
 * one by one, each to its end outside any quoted value, so a `<` in an attribute's words is never taken for one.
 */
function factsAt(inner: string): number {
  let i = 0;
  while ((i = inner.indexOf('<', i)) >= 0) {
    if (inner.startsWith('<!--', i)) {
      const end = inner.indexOf('-->', i + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (!/[a-z]/i.test(inner[i + 1] ?? '')) {
      i++;
      continue;
    }
    let j = i + 1;
    let quote = '';
    for (; j < inner.length; j++) {
      const c = inner[j];
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    if (j >= inner.length) break;
    if (PART_TAG.test(inner.slice(i + 1, j))) return i;
    i = j + 1;
  }
  return inner.length;
}

/** A copy's name, as plain words: empty when it names none. */
function nameOf(inner: string): string {
  const at = inner.search(/wprm-fallback-recipe-name\b/i);
  if (at < 0) return '';
  const open = inner.indexOf('>', at);
  if (open < 0) return '';
  const html = inner.slice(open + 1, open + 1 + NAME_CHARS * 8);
  const end = html.search(/<\/h\d/i);
  const words = [
    ...htmlToPlain(end >= 0 ? html.slice(0, end) : html)
      .replace(/\s+/g, ' ')
      .trim()
  ];
  return words.length > NAME_CHARS
    ? `${words
        .slice(0, NAME_CHARS - 1)
        .join('')
        .trimEnd()}…`
    : words.join('');
}

/** Copies named in a note: `Its recipe “A”`, `2 of its recipes (“A” and “B”)`. */
function which(names: string[]): string {
  const named = names.filter(Boolean).map((n) => `“${n}”`);
  return names.length === 1
    ? `Its recipe${named.length ? ` ${named[0]}` : ''}`
    : `${names.length} of its recipes${named.length ? ` (${listed(named)})` : ''}`;
}

/**
 * An item's text with what each recipe it holds a copy of serves and how long it takes written beside the copy's
 * ingredients (#6224), from `recipes`, the export's recipes by ID. A copy counts only where its markers pair up plainly:
 * its opening marker after a closing one (or none), and its closing one next. One cut short, or holding another's
 * opening marker, could be either recipe's, so it gets none. The facts written carry each copy's mark (`marked` when
 * any do), and `notes` accounts for every copy by the marks what the item brings shows (`seen`, from
 * withoutRecipeMarks): it asks the author to check the facts it shows, to add by hand those it doesn't (a layout read
 * in place of the text, markup the reader drops), and those of each copy whose recipe the export doesn't hold or that
 * is cut short.
 */
export function withRecipeFacts(
  content: string,
  recipes: ReadonlyMap<string, readonly RecipeFact[]>
): { content: string; marked: boolean; notes: (seen: ReadonlySet<number>) => string[] } {
  if (!/<!--\s*WPRM Recipe\b/i.test(content)) return { content, marked: false, notes: () => [] };
  // A text with marks' characters of its own is never marked, and its facts are then never named as brought.
  const marking = !MARK_CHARS.test(content);
  /** Each copy given facts, in the text's order: one recipe's twice is two. */
  const written: Array<{ id: string; name: string; facts: readonly RecipeFact[] }> = [];
  const missing = new Map<string, string>();
  let broken = false;
  const marks = [...content.matchAll(MARKER)].map((m) => ({ at: m.index, end: m.index + m[0].length, close: !!m[1], id: m[2] ?? '' }));
  let out = '';
  let from = 0;
  marks.forEach((open, i) => {
    if (open.close) return;
    const close = marks[i + 1];
    if (!open.id || !close?.close || !(i === 0 || marks[i - 1].close)) {
      broken = true;
      return;
    }
    const inner = content.slice(open.end, close.at);
    if ((inner.match(CONTAINER)?.length ?? 0) > 1) {
      broken = true;
      return;
    }
    const facts = recipes.get(open.id);
    if (!facts) {
      if (!missing.has(open.id)) missing.set(open.id, nameOf(inner));
      return;
    }
    if (!facts.length) return;
    written.push({ id: open.id, name: nameOf(inner), facts });
    const at = open.end + factsAt(inner);
    // The last line carries the copy's mark, in its words, so the mark is read wherever those are.
    const n = written.length - 1;
    out += `${content.slice(from, at)}${facts.map((f, i) => `<p><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.text)}${marking && i === facts.length - 1 ? mark(n) : ''}</p>`).join('')}`;
    from = at;
  });
  const notes = (seen: ReadonlySet<number>): string[] => {
    // A recipe is named once, however many of its copies there are.
    const byId = (list: typeof written) => [...new Map(list.map((c) => [c.id, c])).values()];
    const kept = byId(written.filter((_c, n) => seen.has(n)));
    const left = byId(written.filter((_c, n) => !seen.has(n)));
    const notes: string[] = [];
    if (kept.length) {
      const kinds = new Set(kept.flatMap((c) => c.facts.map((f) => f.kind)));
      const what = listed([...(kinds.has('servings') ? ['servings'] : []), ...(kinds.has('time') ? ['times'] : [])]);
      notes.push(
        kept.length === 1
          ? `Its recipe’s ${what} are written beside its ingredients, as the old site’s recipe card showed them: check them before the site goes live.`
          : `Its recipes’ ${what} are written beside each one’s ingredients, as the old site’s recipe cards showed them: check them before the site goes live.`
      );
    }
    if (left.length)
      notes.push(
        `${which(left.map((c) => c.name))} had servings and times on the old site that couldn’t be brought with its text: add them by hand where the recipe shows, if it does.`
      );
    if (missing.size) {
      const one = missing.size === 1;
      notes.push(
        `${which([...missing.values()])} came from WP Recipe Maker, which kept what ${one ? 'it serves and how long it takes' : 'they serve and how long they take'} apart from the text, and the export doesn’t hold ${one ? 'that recipe' : 'those recipes'} (or only in the trash): add the servings and times by hand if the old site showed them.`
      );
    }
    if (broken)
      notes.push(
        'Its text holds a copy of a WP Recipe Maker recipe that is cut short, so which recipe it is can’t be told: no servings or times were written into it. Add them by hand if the old site showed them.'
      );
    return notes;
  };
  return { content: `${out}${content.slice(from)}`, marked: marking && written.length > 0, notes };
}
