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

/** A copy's opening marker, which names its recipe. */
const OPEN = /<!--\s*WPRM Recipe\s+(\d{1,20})\s*-->/gi;
/**
 * A copy of a recipe in its post's text, from its opening marker to its closing one, never across another copy's opening
 * marker: one left unclosed is no copy, so the facts of its recipe are never written into the next.
 */
const COPY = /(<!--\s*WPRM Recipe\s+(\d{1,20})\s*-->)((?:(?!<!--\s*WPRM Recipe\s)[\s\S])*?)(<!--\s*End WPRM Recipe\s*-->)/gi;
/** Where in a copy its card showed the facts: before its equipment, ingredients, steps or notes, whichever comes first. */
const PARTS = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bwprm-fallback-recipe-(?:equipment|ingredients|instructions|notes)\b/i;
/** A copy's name. */
const NAME = /<h\d\b[^>]*\bclass\s*=\s*["'][^"']*\bwprm-fallback-recipe-name\b[^"']*["'][^>]*>([\s\S]*?)<\/h\d>/i;
/** The longest name a note gives a copy. */
const NAME_CHARS = 200;

/** Facts joined in words: `a`, `a and b`, `a, b and c`. */
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** What became of each recipe a text holds a copy of, by its ID: its facts written, of these kinds, or its recipe missing. */
type Copy = { kinds: ReadonlySet<RecipeFact['kind']> } | { missing: string };

/**
 * A post's text with what each recipe it holds a copy of serves and how long it takes written beside its ingredients,
 * from `recipes`, the export's recipes by ID. Its `notes` are for the text read of it, `read` (all of it, or the parts a
 * layout keeps): they ask the author to check what was written into each copy read, and name each copy read whose recipe
 * the export doesn't hold. A text with no copy comes back as it is, with no notes.
 */
export function withRecipeFacts(
  content: string,
  recipes: ReadonlyMap<string, readonly RecipeFact[]>
): { content: string; notes: (read: string) => string[] } {
  if (!/<!--\s*WPRM Recipe\s/i.test(content)) return { content, notes: () => [] };
  const copies = new Map<string, Copy>();
  const out = content.replace(COPY, (whole, open: string, id: string, inner: string, close: string) => {
    const facts = recipes.get(id);
    if (!facts) {
      if (!copies.has(id)) {
        const name = NAME.exec(inner);
        const words = name
          ? [
              ...htmlToPlain(name[1].slice(0, NAME_CHARS * 8))
                .replace(/\s+/g, ' ')
                .trim()
            ]
          : [];
        copies.set(id, { missing: words.slice(0, NAME_CHARS).join('').trim() });
      }
      return whole;
    }
    if (!facts.length) return whole;
    if (!copies.has(id)) copies.set(id, { kinds: new Set(facts.map((f) => f.kind)) });
    const html = facts.map((f) => `<p><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.text)}</p>`).join('');
    const at = PARTS.exec(inner);
    const placed = at ? `${inner.slice(0, at.index)}${html}${inner.slice(at.index)}` : `${inner}${html}`;
    return `${open}${placed}${close}`;
  });
  const notes = (read: string): string[] => {
    const ids = new Set([...read.matchAll(OPEN)].map((m) => m[1]));
    const written = [...copies].filter(([id, c]) => ids.has(id) && 'kinds' in c).map(([, c]) => c as Exclude<Copy, { missing: string }>);
    const missing = [...copies].filter(([id, c]) => ids.has(id) && 'missing' in c).map(([, c]) => (c as { missing: string }).missing);
    const out: string[] = [];
    if (written.length) {
      const kinds = new Set(written.flatMap((c) => [...c.kinds]));
      const what = listed([...(kinds.has('servings') ? ['servings'] : []), ...(kinds.has('time') ? ['times'] : [])]);
      out.push(
        written.length === 1
          ? `Its recipe’s ${what} are written beside its ingredients, as the old site’s recipe card showed them: check them before the site goes live.`
          : `Its ${written.length} recipes’ ${what} are written beside each one’s ingredients, as the old site’s recipe cards showed them: check them before the site goes live.`
      );
    }
    if (missing.length) {
      const named = missing.filter(Boolean).map((n) => `“${n}”`);
      const one = missing.length === 1;
      const which = one
        ? `Its recipe${named.length ? ` ${named[0]}` : ''}`
        : `${missing.length} of its recipes${named.length ? ` (${listed(named)})` : ''}`;
      out.push(
        `${which} came from WP Recipe Maker, which kept what ${one ? 'it serves and how long it takes' : 'they serve and how long they take'} apart from the text, and the export doesn’t hold ${one ? 'that recipe' : 'those recipes'} (or only in the trash): add the servings and times by hand if the old site showed them.`
      );
    }
    return out;
  };
  return { content: out, notes };
}
