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
  'wprm_prep_time_zero',
  'wprm_cook_time',
  'wprm_cook_time_zero',
  'wprm_custom_time',
  'wprm_custom_time_zero',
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

/**
 * A time the plugin keeps in minutes, in words (`1 hour 30 minutes`), read as its card reads it (PHP's `intval`, its
 * leading whole number): empty for none, unless `showZero`, the plugin's own flag for a time shown as 0 minutes.
 */
export function recipeTime(value: string | undefined, showZero = false): string {
  // Its leading number, as `1e-2` or `2.5`, cut to a whole one, as `-0.5` is 0: 0 for none, and a negative one none.
  const lead = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(value ?? '');
  const read = lead ? Math.trunc(Number(lead[0])) : 0;
  if (!Number.isFinite(read) || read < 0 || read > 9_999_999) return '';
  const minutes = read;
  if (!minutes) return showZero ? '0 minutes' : '';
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
  const time = (key: string, label: string, zero?: string) => {
    // The flag is set as PHP keeps `true`, and read as PHP reads a string: only empty and `0` are false.
    const flag = zero ? (meta.get(zero) ?? '') : '';
    const text = recipeTime(meta.get(key), flag !== '' && flag !== '0');
    if (text) facts.push({ label, text, kind: 'time' });
  };
  time('wprm_prep_time', 'Prep time', 'wprm_prep_time_zero');
  time('wprm_cook_time', 'Cook time', 'wprm_cook_time_zero');
  time('wprm_custom_time', plain(meta, 'wprm_custom_time_label', FACT_CHARS) || 'Other time', 'wprm_custom_time_zero');
  time('wprm_total_time', 'Total time');
  return facts;
}

/** Text as HTML in a post's text: never markup, nor a shortcode its reader would read (its brackets as entities). */
const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\[/g, '&#91;').replace(/\]/g, '&#93;');

/** A copy's opening marker, which names its recipe, or its closing one: a comment's own words. */
const MARKER = /^\s*(End\s+)?WPRM Recipe\b(?:\s+(\d{1,20}))?\s*$/i;
/** The options the plugin writes in a comment of their own between a copy's opening marker and its container. */
const OPTIONS = /^\s*[\w-]+="[^"]*"(?:\s+[\w-]+="[^"]*")*\s*$/;
/** A copy's own container, which it opens with and holds one of: a second is another copy's. */
const CONTAINER = 'wprm-fallback-recipe';
/** The parts of a copy its card showed the facts before: its equipment, ingredients, steps or notes. */
const PARTS = new Set(['equipment', 'ingredients', 'instructions', 'notes'].map((p) => `${CONTAINER}-${p}`));
/** A copy's name heading. */
const NAME = `${CONTAINER}-name`;
/** The longest name a note gives a copy. */
const NAME_CHARS = 200;
/** Elements whose words a browser reads in HTML as text alone, never as markup, to their end tag. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
/** SVG's and MathML's elements whose own words a browser reads as HTML again, by the element they are in. */
const HTML_IN: Readonly<Record<string, ReadonlySet<string>>> = {
  svg: new Set(['foreignobject', 'desc', 'title']),
  math: new Set(['mi', 'mo', 'mn', 'ms', 'mtext'])
};
/** The encodings that make MathML's `annotation-xml` hold HTML. */
const HTML_ANNOTATION = new Set(['text/html', 'application/xhtml+xml']);
/** The elements that open or leave SVG, MathML or HTML in them, whose end tags close what they opened. */
const NESTING = new Set(['svg', 'math', 'annotation-xml', ...HTML_IN.svg, ...HTML_IN.math]);
/** The deepest SVG, MathML and HTML in them read apart: what is deeper is read as the deepest. */
const MAX_NESTING = 256;

/**
 * A comment that is a marker or the plugin's options, a start tag of a copy's own classes, or a
 * heading's end tag, where it is in the text: the parts of HTML a copy is read by, and nothing else, so a long post costs
 * only its copies.
 */
type Token =
  | { kind: 'comment'; at: number; end: number; text: string }
  | { kind: 'open'; at: number; end: number; name: string; classes: ReadonlySet<string> }
  | { kind: 'close'; at: number; end: number; name: string };

/**
 * The comments and tags of `html` a copy is read by (Token), as a browser reads them, in one pass: a tag's attributes
 * each to its end (a quoted value to its quote, so a `<` or a marker in one is a word), and what a raw text element
 * holds as its words.
 */
export function tokens(html: string): Token[] {
  const out: Token[] = [];
  const space = /\s/;
  /**
   * The SVG and MathML a tag is in, and the HTML in them, innermost last: each its element and whether it is foreign.
   * A `title` or `style` in SVG holds markup, never words alone.
   */
  const nesting: Array<{ name: string; foreign: 'svg' | 'math' | null }> = [];
  /** How many of those it is in past MAX_NESTING, read as foreign until their end tags close them. */
  let deeper = 0;
  let i = 0;
  while ((i = html.indexOf('<', i)) >= 0) {
    if (html.startsWith('<!--', i)) {
      // `<!-->` and `<!--->` end at once, as a browser ends them; one never closed runs to the end.
      const abrupt = html.startsWith('<!-->', i) ? i + 5 : html.startsWith('<!--->', i) ? i + 6 : -1;
      const close = abrupt >= 0 ? abrupt - 3 : html.indexOf('-->', i + 4);
      const end = close < 0 ? html.length : close + 3;
      const text = abrupt >= 0 ? '' : html.slice(i + 4, close < 0 ? html.length : close);
      if (text.length <= 4096 && (MARKER.test(text) || OPTIONS.test(text))) out.push({ kind: 'comment', at: i, end, text });
      i = end;
      continue;
    }
    const c = html[i + 1] ?? '';
    // CDATA in SVG or MathML is words to its `]]>`.
    if ((deeper || nesting.at(-1)?.foreign) && html.startsWith('<![CDATA[', i)) {
      const end = html.indexOf(']]>', i + 9);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    // `<!…>` and `<?…>` are comments of a kind no copy is read by.
    if (c === '!' || c === '?') {
      const end = html.indexOf('>', i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const closing = c === '/';
    if (!/[a-z]/i.test(html[closing ? i + 2 : i + 1] ?? '')) {
      i++;
      continue;
    }
    let j = closing ? i + 2 : i + 1;
    const nameAt = j;
    while (j < html.length && !space.test(html[j]) && html[j] !== '/' && html[j] !== '>') j++;
    const name = html.slice(nameAt, j).toLowerCase();
    let classes = '';
    let seenClass = false;
    let encoding = '';
    let ended = false;
    // Closed as it opens: a `/` of its own just before its `>`, never one an unquoted value ends with.
    let selfClosed = false;
    while (j < html.length) {
      const ch = html[j];
      if (space.test(ch) || ch === '/') {
        selfClosed = ch === '/' && html[j + 1] === '>';
        j++;
        continue;
      }
      if (ch === '>') {
        ended = true;
        j++;
        break;
      }
      // An attribute's name runs to a space, `/`, `>` or `=`, though one may begin with `=`.
      const attrAt = j++;
      while (j < html.length && !space.test(html[j]) && html[j] !== '/' && html[j] !== '>' && html[j] !== '=') j++;
      const attr = html.slice(attrAt, j).toLowerCase();
      let k = j;
      while (k < html.length && space.test(html[k])) k++;
      let value = '';
      if (html[k] === '=') {
        k++;
        while (k < html.length && space.test(html[k])) k++;
        const q = html[k];
        if (q === '"' || q === "'") {
          const end = html.indexOf(q, k + 1);
          if (end < 0) {
            j = html.length;
            break;
          }
          value = html.slice(k + 1, end);
          j = end + 1;
        } else {
          const at = k;
          while (k < html.length && !space.test(html[k]) && html[k] !== '>') k++;
          value = html.slice(at, k);
          j = k;
        }
      }
      // The first of an attribute named twice is the one a browser keeps.
      if (attr === 'class' && !seenClass) {
        seenClass = true;
        classes = value;
      }
      if (attr === 'encoding' && !encoding) encoding = value.trim().toLowerCase() || ' ';
    }
    // A tag the text ends inside is no tag.
    if (!ended) break;
    if (closing) {
      if (deeper) {
        if (NESTING.has(name)) deeper--;
      } else if (nesting.at(-1)?.name === name) nesting.pop();
      if (/^h[1-6]$/.test(name)) out.push({ kind: 'close', at: i, end: j, name });
      i = j;
      continue;
    }
    if (classes.toLowerCase().includes(CONTAINER))
      out.push({ kind: 'open', at: i, end: j, name, classes: new Set(classes.toLowerCase().split(/\s+/).filter(Boolean)) });
    i = j;
    const inside = nesting.at(-1)?.foreign ?? null;
    /** What it opens, when it opens SVG, MathML or HTML in them. */
    const opens =
      name === 'svg' || name === 'math'
        ? name
        : !inside
          ? undefined
          : HTML_IN[inside].has(name) || (inside === 'math' && name === 'annotation-xml' && HTML_ANNOTATION.has(encoding))
            ? null
            : inside === 'math' && name === 'annotation-xml'
              ? 'math'
              : undefined;
    // One closed as it opens (`<title />`) holds nothing.
    if (opens !== undefined && !selfClosed) {
      if (deeper || nesting.length >= MAX_NESTING) deeper++;
      else nesting.push({ name, foreign: opens });
      continue;
    }
    if (inside || deeper) continue;
    if (name === 'plaintext') break;
    if (RAW_TEXT.has(name)) {
      const endTag = new RegExp(`</${name}[\\s/>]`, 'gi');
      endTag.lastIndex = j;
      const found = endTag.exec(html);
      // One never closed holds the rest of the text as words, as a browser reads it.
      if (!found) break;
      i = found.index;
    }
  }
  return out;
}

/** Facts joined in words: `a`, `a and b`, `a, b and c`. */
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/**
 * A copy's name, as plain words, from the words of its name heading (`toks[n]`) to that heading's end tag, or the
 * copy's end (`toks[last]`, its closing marker) for one never closed.
 */
function nameOf(content: string, toks: readonly Token[], n: number, last: number): string {
  const head = toks[n];
  if (head.kind !== 'open') return '';
  let end = toks[last].at;
  for (let k = n + 1; k < last; k++) {
    const t = toks[k];
    if (t.kind === 'close') {
      end = t.at;
      break;
    }
  }
  const words = [
    ...htmlToPlain(content.slice(head.end, Math.min(end, head.end + NAME_CHARS * 8)))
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
 * An item's text with what each recipe it holds a copy of serves and how long it takes written into the copy, before
 * the first of its equipment, ingredients, steps and notes (#6224), from `recipes`, the export's recipes by ID. The
 * text is read as a browser reads it (tokens), so a marker or a class in an attribute's words or a raw text element's
 * is never one. A copy counts only as the plugin writes it: its opening marker after a closing one (or none), its own
 * container next (past only the plugin's options), one container in all, and its closing marker the next marker. One
 * cut short could be either recipe's, so it gets none. Its `notes` ask the author to check that the facts written show
 * with each recipe and match the old site (a layout read in place of the text, or markup its reader drops, can leave
 * them out), and to add by hand those of each copy whose recipe the export doesn't hold or that is cut short.
 */
export function withRecipeFacts(
  content: string,
  recipes: ReadonlyMap<string, readonly RecipeFact[]>
): { content: string; notes: string[] } {
  if (!/<!--\s*(End\s+)?WPRM Recipe\b/i.test(content)) return { content, notes: [] };
  const toks = tokens(content);
  /** The markers among the tokens, by their place in them. */
  const marks: Array<{ n: number; close: boolean; id: string }> = [];
  toks.forEach((t, n) => {
    const m = t.kind === 'comment' ? MARKER.exec(t.text) : null;
    if (m) marks.push({ n, close: !!m[1], id: m[2] ?? '' });
  });
  /** Each copy given facts, in the text's order: one recipe's twice is two. */
  const written: Array<{ id: string; name: string; facts: readonly RecipeFact[] }> = [];
  const missing = new Map<string, string>();
  let broken = false;
  let out = '';
  let from = 0;
  marks.forEach((open, i) => {
    if (open.close) return;
    const close = marks[i + 1];
    if (!open.id || !close?.close || !(i === 0 || marks[i - 1].close)) {
      broken = true;
      return;
    }
    // Its container, past nothing but space and the plugin's options.
    let first = open.n + 1;
    if (toks[first]?.kind === 'comment' && OPTIONS.test((toks[first] as { text: string }).text)) first++;
    const container = toks[first];
    const between = (a: number, b: number) => content.slice(toks[a].end, toks[b].at).trim() === '';
    if (
      first >= close.n ||
      container.kind !== 'open' ||
      container.name !== 'div' ||
      !container.classes.has(CONTAINER) ||
      !between(open.n, open.n + 1) ||
      (first > open.n + 1 && !between(open.n + 1, first))
    ) {
      broken = true;
      return;
    }
    let part = -1;
    let name = -1;
    let containers = 0;
    for (let k = first; k < close.n; k++) {
      const t = toks[k];
      if (t.kind !== 'open') continue;
      if (t.classes.has(CONTAINER)) containers++;
      if (part < 0 && [...t.classes].some((c) => PARTS.has(c))) part = k;
      if (name < 0 && t.classes.has(NAME)) name = k;
    }
    if (containers > 1) {
      broken = true;
      return;
    }
    const title = name < 0 ? '' : nameOf(content, toks, name, close.n);
    const facts = recipes.get(open.id);
    if (!facts) {
      if (!missing.has(open.id)) missing.set(open.id, title);
      return;
    }
    if (!facts.length) return;
    written.push({ id: open.id, name: title, facts });
    const at = toks[part < 0 ? close.n : part].at;
    out += `${content.slice(from, at)}${facts.map((f) => `<p><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.text)}</p>`).join('')}`;
    from = at;
  });
  const notes: string[] = [];
  // A recipe is named once, however many of its copies there are.
  const copies = [...new Map(written.map((c) => [c.id, c])).values()];
  if (copies.length) {
    const kinds = new Set(copies.flatMap((c) => c.facts.map((f) => f.kind)));
    const what = listed([...(kinds.has('servings') ? ['servings'] : []), ...(kinds.has('time') ? ['times'] : [])]);
    notes.push(
      copies.length === 1
        ? `Its recipe’s ${what} are written into its text from WP Recipe Maker’s record of the recipe, which the export keeps apart from the text: check they show with the recipe and match the old site before the site goes live, and add any that don’t by hand.`
        : `Its recipes’ ${what} are written into its text from WP Recipe Maker’s records of them, which the export keeps apart from the text: check they show with each recipe and match the old site before the site goes live, and add any that don’t by hand.`
    );
  }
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
  return { content: `${out}${content.slice(from)}`, notes };
}
