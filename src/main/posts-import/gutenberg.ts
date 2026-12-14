/**
 * Core block-editor layouts on a WordPress page (#3874). A block-editor page keeps its blocks in its text, each between
 * comments that name it and hold its settings as JSON (`<!-- wp:columns {"align":"wide"} -->` … `<!-- /wp:columns -->`,
 * or `<!-- wp:spacer /-->` alone), its HTML between them. Its layout blocks are read here into sections of the site's
 * design, as Page Builder's and Elementor's widgets are (see siteorigin.ts): a cover as a hero, columns of cards as a
 * grid of them, media beside text as content with an image, a group of a heading, a line and buttons as a call to
 * action, and a row of buttons as one. A group that is none of those is read block by block.
 *
 * Nothing read is trusted: the text is scanned once, its blocks' nesting and number are bounded, and every setting is
 * checked for its type where it is used. A block whose content a section can't hold whole is its own HTML, read as the
 * rest of the page's text is, so nothing in it is lost.
 */
import { decodeEntities } from '@shared/html-entities';
import { POSTS_COMPONENT_ID } from '@shared/posts-section';
import type { RichText } from '@shared/types';
import {
  MAX_LAYOUT_WIDGETS,
  attachment,
  plain,
  type SectionReader,
  type SoButton,
  type SoPart,
  type SoPicture,
  type SoSection
} from './siteorigin';

/** What the import notes call the editor a page's layouts come from (see wordpress-source.ts). */
export const BLOCK_EDITOR = 'block editor';

/** The deepest blocks are followed, the most read in one text, and the longest settings read. */
const MAX_DEPTH = 24;
const MAX_BLOCKS = 20_000;
const MAX_SETTINGS_CHARS = 16_384;

/** A block: its name (`core/` left off), its settings, and what it holds, HTML and blocks in the order it has them. */
export interface Block {
  name: string;
  attrs: Record<string, unknown>;
  inner: Array<string | Block>;
  /** Where its markup starts and ends in the text read, its comments included. */
  start: number;
  end: number;
  /** Left open, or closed out of turn: never read as a layout. */
  damaged?: true;
}

/** A block comment's start: `/` when it closes a block, then `wp:` and the block's name, which ends the comment's first word. */
const DELIMITER = /^\s*(\/)?wp:([a-z][a-z0-9_-]*(?:\/[a-z][a-z0-9_-]*)?)(?=\s|\/?$)/;

/**
 * The blocks of a block-editor text, with the HTML between them as it is. A block left open ends where the text, or the
 * block around it, does, and is damaged; so is one a closer of a block around it ends. A closer of no open block is read
 * past. Null when the text holds no block, or more, or deeper, than are read: it is then read as HTML alone.
 */
export function parseBlocks(text: string): Array<string | Block> | null {
  if (!text.includes('<!-- wp:')) return null;
  const root: Block = { name: '#root', attrs: {}, inner: [], start: 0, end: text.length };
  const stack: Block[] = [root];
  let count = 0;
  let at = 0;
  let html = 0;
  const top = () => stack[stack.length - 1];
  const addHtml = (end: number) => {
    if (end > html) top().inner.push(text.slice(html, end));
  };
  while (at < text.length) {
    const open = text.indexOf('<!--', at);
    if (open < 0) break;
    const close = text.indexOf('-->', open + 4);
    if (close < 0) break;
    at = close + 3;
    const m = DELIMITER.exec(text.slice(open + 4, Math.min(close, open + 4 + 120)));
    if (!m) continue;
    const name = m[2].startsWith('core/') ? m[2].slice(5) : m[2];
    if (m[1]) {
      // A closer holds its name alone: one with more is no block's.
      if (text.slice(open + 4 + m[0].length, close).trim()) continue;
      let i = stack.length - 1;
      while (i > 0 && stack[i].name !== name) i--;
      if (i <= 0) continue;
      addHtml(open);
      // Those left open inside it end with it, damaged.
      for (let j = stack.length - 1; j >= i; j--) {
        stack[j].end = at;
        if (j > i) stack[j].damaged = true;
      }
      stack.length = i;
      html = at;
      continue;
    }
    if (++count > MAX_BLOCKS) return null;
    // Its settings, then `/` when it holds nothing.
    let raw = text.slice(open + 4 + m[0].length, close).trim();
    const lone = raw.endsWith('/');
    if (lone) raw = raw.slice(0, -1).trim();
    addHtml(open);
    html = at;
    const attrs = settings(raw);
    // Settings that can't be read leave the block to be read as its HTML.
    const block: Block = { name, attrs: attrs ?? {}, inner: [], start: open, end: at, ...(attrs ? {} : { damaged: true as const }) };
    top().inner.push(block);
    if (lone) continue;
    if (stack.length > MAX_DEPTH) return null;
    stack.push(block);
  }
  addHtml(text.length);
  for (let j = stack.length - 1; j > 0; j--) {
    stack[j].end = text.length;
    stack[j].damaged = true;
  }
  return root.inner;
}

/** A block's settings: a JSON object, none when it has none, or null when they can't be read. */
function settings(raw: string): Record<string, unknown> | null {
  if (!raw) return {};
  if (!raw.startsWith('{') || raw.length > MAX_SETTINGS_CHARS) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Space as WordPress's block parser reads it: PCRE's `\s`, never a no-break space. */
const isSpace = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v';
const NAME = /[a-z][a-z0-9_-]*/y;

/**
 * Where an HTML comment opened at a place ends, as a browser ends it: at `-->` or `--!>`, or at once for `<!-->` and
 * `<!--->`. The next `--!>` is found once for every place before it, so reading a text through stays linear.
 */
function commentEnds(text: string): (start: number) => number {
  // The next of each at or past the last place asked about (-1: none is), found again only once passed.
  let bang: number | null = null;
  let dash: number | null = null;
  return (start) => {
    if (text.startsWith('>', start + 4)) return start + 5;
    if (text.startsWith('->', start + 4)) return start + 6;
    if (bang === null || (bang >= 0 && bang < start + 4)) bang = text.indexOf('--!>', start + 4);
    if (dash === null || (dash >= 0 && dash < start + 4)) dash = text.indexOf('-->', start + 4);
    return bang >= 0 && (dash < 0 || bang < dash) ? bang + 4 : dash < 0 ? -1 : dash + 3;
  };
}

type Token = { start: number; end: number; closer: boolean; lone: boolean; name: string };

/**
 * A block-editor text's block comments, found as WordPress's own parser finds them (#6159): its pattern searched
 * through the text, not comment by comment (`WP_Block_Parser::next_token`). `<!--`, space, `/` for a closer, `wp:`,
 * a name with its namespace, space, then settings that run to the first `}` with space and `-->` after it, then `/`
 * for one that holds nothing.
 */
function* blockTokens(text: string): Generator<Token> {
  // The first end of settings at or past a place, found once for every place after it too.
  const ends = /\}[ \t\n\r\f\v]+(\/?)-->/g;
  let ended: { at: number; m: RegExpExecArray | null } | null = null;
  const settingsEnd = (from: number) => {
    if (!ended || (ended.m && ended.m.index < from)) {
      ends.lastIndex = from;
      ended = { at: from, m: ends.exec(text) };
    }
    return ended.m;
  };
  const name = (at: number) => {
    NAME.lastIndex = at;
    return NAME.exec(text)?.[0];
  };
  let at = 0;
  for (;;) {
    const open = text.indexOf('<!--', at);
    if (open < 0) return;
    at = open + 1;
    let i = open + 4;
    if (!isSpace(text[i])) continue;
    while (isSpace(text[i])) i++;
    const closer = text[i] === '/';
    if (closer) i++;
    if (!text.startsWith('wp:', i)) continue;
    i += 3;
    const first = name(i);
    if (!first) continue;
    i += first.length;
    let full = first;
    if (text[i] === '/') {
      const second = name(i + 1);
      if (!second) continue;
      i += 1 + second.length;
      full = `${first}/${second}`;
    }
    if (!isSpace(text[i])) continue;
    while (isSpace(text[i])) i++;
    let lone: boolean;
    let end: number;
    const settings = text[i] === '{' ? settingsEnd(i) : null;
    if (settings) {
      lone = settings[1] === '/';
      end = settings.index + settings[0].length;
    } else if (text.startsWith('-->', i) || text.startsWith('/-->', i)) {
      lone = text[i] === '/';
      end = i + (lone ? 4 : 3);
    } else continue;
    at = end;
    yield { start: open, end, closer, lone, name: full.startsWith('core/') ? full.slice(5) : full };
  }
}

/**
 * Block-editor text without a Query Loop's message for no results (#6159), which WordPress shows only while the loop
 * finds no posts: never words of the page's own. Its blocks are read as WordPress's parser reads them
 * (`WP_Block_Parser::proceed`): a closer ends the block opened last, whatever it names, and one with none open leaves
 * the rest of the text as plain HTML. A message goes, from its opener to its own closer, whatever it holds. One that
 * isn't closed so (left open, or ended by another block's closer), or a comment WordPress doesn't read as one, is
 * left as the text it is: `damaged` says one is still there, for the review to say it may show beside the posts.
 */
export function withoutListMessages(text: string): { text: string; damaged: boolean } {
  if (!/wp:(?:core\/)?query-no-results\b/.test(text)) return { text, damaged: false };
  const cut: Array<[number, number]> = [];
  const stack: Token[] = [];
  // Read only where WordPress's parsers agree: the older one searches its pattern through the text, the newer
  // (`WP_Block_Processor`, 7.2) reads one HTML comment at a time, and they read a vertical tab or form feed apart.
  // Each block comment must be one whole HTML comment, else none is taken out.
  if (/[\v\f]/.test(text)) return { text, damaged: true };
  let comment = text.indexOf('<!--');
  const commentEnd = commentEnds(text);
  // Where the message being cut opened, and how many blocks were open around it (-1: none is being cut).
  let from = -1;
  let depth = -1;
  for (const t of blockTokens(text)) {
    // The HTML comment it starts in, which must be its own.
    while (comment >= 0 && comment < t.start) {
      const end = commentEnd(comment);
      if (end < 0) return { text, damaged: true };
      comment = text.indexOf('<!--', end);
    }
    if (comment !== t.start || commentEnd(t.start) !== t.end) return { text, damaged: true };
    if (t.lone) {
      if (from < 0 && t.name === 'query-no-results' && !t.closer) cut.push([t.start, t.end]);
      continue;
    }
    if (!t.closer) {
      if (from < 0 && t.name === 'query-no-results') {
        from = t.start;
        depth = stack.length;
      }
      stack.push(t);
      continue;
    }
    const top = stack.pop();
    // With none open, WordPress reads the rest as plain HTML.
    if (!top) break;
    if (from >= 0 && stack.length === depth) {
      if (t.name === 'query-no-results') cut.push([from, t.end]);
      from = -1;
    }
  }
  let out = '';
  let kept = 0;
  for (const [start, end] of cut) {
    out += text.slice(kept, start);
    kept = end;
  }
  out += text.slice(kept);
  return { text: out, damaged: /wp:(?:core\/)?query-no-results\b/.test(out) };
}

/**
 * How many lists of posts a block-editor text holds (#6159): Query Loops and Latest Posts blocks, and Spectra's grids,
 * masonry, carousels and timelines of posts (#6283), wherever they are, read as leniently as its layouts are, so each
 * one they make a Posts section of is counted, and each they don't is said to be left out.
 */
export function postListCount(text: string): number {
  return (
    text.match(
      /<!--\s*wp:(?:(?:core\/)?(?:query|latest-posts)|uagb\/post-(?:grid|masonry|carousel|timeline))(?=\s+\{|\s*\/?-->|\s+\/\s*-->)/g
    ) ?? []
  ).length;
}

// ---------------------------------------------------------------------------
// Reading a block's markup
// ---------------------------------------------------------------------------

/** A block's own HTML, its inner blocks' left out. */
const ownHtml = (b: Block) => b.inner.filter((x): x is string => typeof x === 'string').join('');
/** The blocks a block holds, in order. */
const innerBlocks = (b: Block) => b.inner.filter((x): x is Block => typeof x !== 'string');
/** Whether `b`, or a block inside it, is damaged. */
const damaged = (b: Block): boolean => !!b.damaged || innerBlocks(b).some(damaged);
/** The text a block takes up, comments and all. */
const blockHtml = (text: string, b: Block) => text.slice(b.start, b.end);

/** A tag's attributes, their entities read: the first of each name. */
function tagAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/\s([a-z][a-z0-9_:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    const k = m[1].toLowerCase();
    if (!Object.hasOwn(out, k)) out[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '', true);
  }
  return out;
}

/** Every tag of `html` named `name`, each with its attributes. */
const tags = (html: string, name: string) => [...html.matchAll(new RegExp(`<${name}\\b[^<>]*>`, 'gi'))].map((m) => tagAttrs(m[0]));

/** Words and the marks around them, as a section's plain field takes them: never a link, a picture or a block. */
const WORDS = /^(?:[^<]|<\/?(?:strong|b|em|i|span|mark|br)\b(?:[^<>"']|"[^"<>]*"|'[^'<>]*')*>)*$/i;
/** The most a plain field of a section takes before its block is read as text: words it would otherwise cut. */
const PLAIN_CHARS = 600;
/**
 * The words of HTML that holds only them, or null. Never a shortcode's brackets, whose gallery or embed only the page's
 * text reads (see readShortcodes), nor more than a section's field takes.
 */
const wordsOnly = (html: string) =>
  html.length <= PLAIN_CHARS * 4 && !html.includes('[') && WORDS.test(html) && html.replace(/<[^<>]*>/g, '').trim() ? html.trim() : null;
/** Visible words outside the tags of a block's own HTML: a layout made of its inner blocks alone would leave them out. */
const ownWords = (b: Block) => !!decodeEntities(ownHtml(b).replace(/<[^<>]*>/g, ''), true).trim();

/** A heading block's words, as HTML, or null when it holds more than words. */
function headingOf(b: Block): string | null {
  if (b.name !== 'heading' || innerBlocks(b).length) return null;
  const html = ownHtml(b);
  const m = html.length <= PLAIN_CHARS * 8 ? /^\s*<h([1-6])\b[^<>]*>([\s\S]*)<\/h\1>\s*$/i.exec(html) : null;
  return m ? wordsOnly(m[2]) : null;
}

/** A paragraph block's words, as HTML, or null when it holds more than words. */
function paragraphOf(b: Block): string | null {
  if (b.name !== 'paragraph' || innerBlocks(b).length) return null;
  const html = ownHtml(b);
  const m = html.length <= PLAIN_CHARS * 8 ? /^\s*<p\b[^<>]*>([\s\S]*)<\/p>\s*$/i.exec(html) : null;
  return m ? wordsOnly(m[1]) : null;
}

/** The longest a button's label is: one longer is the text's. */
const LABEL_CHARS = 200;

/**
 * A button block's link, or null for one that holds anything else, or links nowhere: a section shows no button without
 * a destination, where the text shows its words.
 */
function buttonOf(b: Block): SoButton | null {
  if (b.name !== 'button' || innerBlocks(b).length) return null;
  const html = ownHtml(b);
  if (
    html.length > PLAIN_CHARS * 8 ||
    (html.match(/<a\b/gi) ?? []).length !== 1 ||
    /<img\b/i.test(html) ||
    ownWords({ ...b, inner: [html.replace(/<a\b[\s\S]*<\/a>/i, '')] })
  )
    return null;
  const anchor = /<a\b[^<>]*>([\s\S]*?)<\/a>/i.exec(html);
  const words = anchor ? wordsOnly(anchor[1]) : null;
  if (!anchor || !words) return null;
  const a = tagAttrs(anchor[0].slice(0, anchor[0].indexOf('>') + 1));
  const label = decodeEntities(words.replace(/<br\b[^<>]*>/gi, ' ').replace(/<[^<>]*>/g, ''), true)
    .replace(/\s+/g, ' ')
    .trim();
  const href = (a.href ?? '').trim();
  return label && href && label.length <= LABEL_CHARS ? { label, href, newTab: a.target === '_blank' } : null;
}

/** A row of buttons' links: one or two, or null for any other. A single button block of an older editor is a row of one. */
function buttonsOf(b: Block): SoButton[] | null {
  if (b.name === 'button') {
    const one = buttonOf(b);
    return one ? [one] : null;
  }
  if (b.name !== 'buttons') return null;
  const inner = innerBlocks(b);
  const buttons = inner.map(buttonOf);
  return inner.length >= 1 && inner.length <= 2 && !ownWords(b) && buttons.every((x): x is SoButton => !!x) ? buttons : null;
}

/** A picture in `html`: its address and description, and its attachment from the `wp-image-N` class WordPress gives it. */
function pictureIn(html: string, id: unknown): SoPicture | null {
  const imgs = tags(html, 'img');
  // One a tag's quoted `<` or `>` hides from the reading of tags is a second picture still.
  if (imgs.length !== 1 || (html.match(/<img\b/gi) ?? []).length !== 1) return null;
  const img = imgs[0];
  const own = /(?:^|\s)wp-image-(\d{1,20})(?:\s|$)/.exec(img.class ?? '');
  const url = (img.src ?? '').trim();
  const att = attachment(id) || attachment(own?.[1]);
  return url || att ? { id: att, url, alt: plain(img.alt ?? '') } : null;
}

/** An image block's picture, when it is the picture alone: never linked, never captioned. */
function imageOf(b: Block): SoPicture | null {
  if (b.name !== 'image' || innerBlocks(b).length) return null;
  const html = ownHtml(b);
  if (/<a\b|<figcaption\b/i.test(html) || ownWords(b)) return null;
  return pictureIn(html, b.attrs.id);
}

// ---------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------

/** A layout block as the sections it fills. */
export type GutenbergLayout =
  /** A cover: its heading and line over its picture (none for a colour alone), and its buttons. */
  | { type: 'hero'; heading: string; lead: string; buttons: SoButton[]; picture: SoPicture | null }
  /** A heading, a line and buttons together, or buttons alone. */
  | { type: 'cta'; heading: string; lead: string; buttons: SoButton[] }
  /** Columns, each a card: its picture, heading, words and a button. */
  | { type: 'cards'; items: Array<{ title: string; text: string; picture: SoPicture | null; button: SoButton | null }> }
  /** Media beside text: its picture, on the end side or the start, beside its heading, its text as HTML and its buttons. */
  | { type: 'media'; heading: string; html: string; picture: SoPicture; end: boolean; buttons: SoButton[] }
  /**
   * A list of the site's newest posts (#6159), a Query Loop's or a Latest Posts block's: how many, of the one category
   * or tag it names by its WordPress ID (none for every post), whether it was paged, its columns when it was a grid of
   * them, and what each shows. A grid without pictures is a list: the section's grid shows each post's picture.
   */
  | {
      type: 'posts';
      count: number;
      columns: 2 | 3 | 4 | null;
      filter: { taxonomy: 'category' | 'post_tag'; id: string } | null;
      paged: boolean;
      /** WordPress put the site's sticky posts first, as it does in a list of every post: a Posts section never does. */
      sticky: boolean;
      /** What each shows; `more` the words of a Read more link under it as HTML, when it had one ('' for WordPress's own). */
      show: { image: boolean; excerpt: boolean; date: boolean; author: boolean; categories: boolean; more?: string };
    };

/** Blocks a cover, a group or a column holds that show nothing a section misses: space, and an empty paragraph. */
const empty = (b: Block) =>
  b.name === 'spacer' ||
  (b.name === 'paragraph' &&
    !innerBlocks(b).length &&
    !/<img\b/i.test(ownHtml(b)) &&
    !decodeEntities(ownHtml(b).replace(/<[^<>]*>/g, ''), true).trim());
const shown = (bs: Block[]) => bs.filter((b) => !empty(b));

/**
 * Blocks in the order a heading, up to two lines of words and a row of buttons take: the heading first, then each part
 * optional after it. Null for any other.
 */
function headed(bs: Block[], needButtons: boolean): { heading: string; lead: string; buttons: SoButton[] } | null {
  const [first, ...rest] = shown(bs);
  const heading = first ? headingOf(first) : null;
  if (!heading) return null;
  const last = rest[rest.length - 1];
  const buttons = last ? buttonsOf(last) : null;
  const lines = buttons ? rest.slice(0, -1) : rest;
  if ((needButtons && !buttons) || lines.length > 2) return null;
  const words = lines.map(paragraphOf);
  if (!words.every((w): w is string => !!w)) return null;
  return { heading, lead: words.map((w) => `<p>${w}</p>`).join(''), buttons: buttons ?? [] };
}

/** A cover as a hero: a heading with a line or two and buttons, over a picture or a colour. Never one over a video. */
function coverOf(b: Block): GutenbergLayout | null {
  const a = b.attrs;
  if (a.backgroundType !== undefined && a.backgroundType !== 'image') return null;
  const content = headed(innerBlocks(b), false);
  if (!content || ownWords(b)) return null;
  // Its picture: the one its markup shows, else the one its settings name (an older cover's background).
  const own = ownHtml(b);
  if (/<video\b/i.test(own)) return null;
  const shows = /<img\b/i.test(own);
  const picture = shows
    ? pictureIn(own, a.id)
    : typeof a.url === 'string' && a.url.trim()
      ? { id: attachment(a.id), url: a.url.trim(), alt: plain(a.alt) }
      : null;
  if (shows && !picture) return null;
  return { type: 'hero', ...content, picture };
}

/** A group of a heading, a line or two and a row of buttons, as a call to action. */
function groupCtaOf(b: Block): GutenbergLayout | null {
  const content = headed(innerBlocks(b), true);
  return content && !ownWords(b) ? { type: 'cta', ...content } : null;
}

/** Columns of cards, two to four alike: each a picture or none, a heading, a line or two, and a button or none. */
function columnsOf(b: Block): GutenbergLayout | null {
  const columns = innerBlocks(b);
  if (columns.length < 2 || columns.length > 4 || ownWords(b) || columns.some((c) => c.name !== 'column' || ownWords(c))) return null;
  // Columns of their own widths are a layout of their own, never a grid of alike cards.
  const widths = new Set(
    columns.map((c) => (typeof c.attrs.width === 'string' || typeof c.attrs.width === 'number' ? String(c.attrs.width) : ''))
  );
  if (widths.size > 1) return null;
  const items: Extract<GutenbergLayout, { type: 'cards' }>['items'] = [];
  for (const c of columns) {
    const bs = shown(innerBlocks(c));
    const picture = bs[0] ? imageOf(bs[0]) : null;
    const content = headed(picture ? bs.slice(1) : bs, false);
    if (!content || content.buttons.length > 1) return null;
    items.push({ title: content.heading, text: content.lead, picture, button: content.buttons[0] ?? null });
  }
  return { type: 'cards', items };
}

/** Blocks a media and text block's text may hold, which a section's rich text holds as they are. */
const MEDIA_TEXT = new Set(['paragraph', 'heading', 'list', 'list-item', 'quote']);

/** Media and text with a picture: its heading, its text, and a row of buttons under it. */
function mediaTextOf(text: string, b: Block): GutenbergLayout | null {
  const a = b.attrs;
  if (a.mediaType !== undefined && a.mediaType !== 'image') return null;
  const own = ownHtml(b);
  // A picture that links somewhere, or one shown as the side's backdrop, is more than a section's picture.
  if (/<a\b|<video\b|<figcaption\b/i.test(own) || ownWords(b) || a.imageFill === true || (typeof a.href === 'string' && a.href.trim()))
    return null;
  const picture = pictureIn(own, a.mediaId);
  if (!picture) return null;
  let bs = shown(innerBlocks(b));
  const last = bs[bs.length - 1];
  const buttons = last ? buttonsOf(last) : null;
  if (buttons) bs = bs.slice(0, -1);
  const first = bs[0] ? headingOf(bs[0]) : null;
  if (first) bs = bs.slice(1);
  const holds = (x: Block): boolean => MEDIA_TEXT.has(x.name) && innerBlocks(x).every(holds);
  if (!bs.every(holds)) return null;
  const html = bs.map((x) => blockHtml(text, x)).join('\n');
  if (!first && !html.trim()) return null;
  return { type: 'media', heading: first ?? '', html, picture, end: a.mediaPosition === 'right', buttons: buttons ?? [] };
}

/** The most posts a list shows: as many as the site's Posts section does. */
const MAX_LISTED = 24;
/** How many posts a Query Loop shows when it doesn't say: WordPress's own number for a page of posts. */
const QUERY_PER_PAGE = 10;
/** How many a Latest Posts block shows when it doesn't say (its block.json). */
const LATEST_POSTS = 5;

/** A number of posts as a block's settings hold it, or null for none a list shows. */
function countOf(v: unknown, none: number): number | null {
  const n = v === undefined || v === null ? none : typeof v === 'string' && /^\d{1,3}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_LISTED ? n : null;
}

/** A WordPress term's ID as a block's settings hold it. */
const termId = (v: unknown) =>
  (typeof v === 'number' && Number.isInteger(v) && v > 0) || (typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v)) ? String(v) : null;

/** A setting a list doesn't narrow by: absent, or empty. */
const unset = (v: unknown) =>
  v === undefined ||
  v === null ||
  v === '' ||
  v === 0 ||
  v === '0' ||
  v === false ||
  (Array.isArray(v) && !v.length) ||
  (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);

/**
 * The one category or tag a Query Loop's `taxQuery` names (`{category: [3]}`, or `{include: {...}}` as newer editors
 * keep it): none for every post, or undefined for any other filter, which a Posts section can't show.
 */
function taxonomyFilter(v: unknown): Extract<GutenbergLayout, { type: 'posts' }>['filter'] | undefined {
  if (unset(v)) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return undefined;
  const q = v as Record<string, unknown>;
  if ('include' in q || 'exclude' in q) {
    if (!unset(q.exclude) || Object.keys(q).some((k) => k !== 'include' && k !== 'exclude')) return undefined;
    return taxonomyFilter(q.include);
  }
  const named = Object.entries(q).filter(([, ids]) => !unset(ids));
  if (!named.length) return null;
  if (named.length > 1) return undefined;
  const [taxonomy, ids] = named[0];
  const id = Array.isArray(ids) && ids.length === 1 ? termId(ids[0]) : null;
  return id && (taxonomy === 'category' || taxonomy === 'post_tag') ? { taxonomy, id } : undefined;
}

/** The settings of a Query Loop's `query` a list reads, each with the values it takes. Any other narrows it. */
const QUERY_SETTINGS: Record<string, (v: unknown) => boolean> = {
  perPage: () => true,
  pages: () => true,
  taxQuery: () => true,
  // The page's own query (`inherit`): never a list of posts on an ordinary page. Left out of the settings it is false.
  inherit: (v) => v === undefined || v === false,
  postType: (v) => v === undefined || v === 'post',
  order: (v) => v === undefined || v === 'desc',
  orderBy: (v) => v === undefined || v === 'date',
  // Every post, newest first (a sticky one among them by its date): never sticky posts alone, or none of them.
  sticky: (v) => v === undefined || v === '' || v === 'ignore'
};

/** The blocks a Query Loop's post template may hold, each shown for every post. */
const TEMPLATE_BLOCKS = new Set([
  'post-title',
  'post-featured-image',
  'post-excerpt',
  'post-date',
  'post-author',
  'post-author-name',
  'post-terms',
  'read-more',
  'group',
  'columns',
  'column',
  'spacer',
  'separator'
]);

/** A grid's columns as a list's settings hold them (`columnCount`, `columns`): those a Posts section has, or null. */
function columnsIn(grid: boolean, n: unknown): 2 | 3 | 4 | null {
  if (!grid) return null;
  const c = n === undefined ? 3 : typeof n === 'number' || typeof n === 'string' ? Number(n) : NaN;
  return Number.isInteger(c) && c >= 2 ? (Math.min(c, 4) as 2 | 3 | 4) : null;
}

/** A setting that is an object, or undefined. */
const record = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** Every block inside `b`, however deep. */
const allInner = (b: Block): Block[] => innerBlocks(b).flatMap((x) => [x, ...allInner(x)]);

/**
 * A Query Loop as a list of the site's newest posts: one of ordinary posts, newest first, that its own settings choose
 * (never the page's own query), of at most one category or tag, its template a post's title and what goes with it.
 * Null for any other, whose blocks a Posts section can't show.
 */
function queryOf(b: Block): GutenbergLayout | null {
  const q = b.attrs.query;
  if (!q || typeof q !== 'object' || Array.isArray(q) || (b.attrs.namespace !== undefined && b.attrs.namespace !== 'core/posts-list'))
    return null;
  const query = q as Record<string, unknown>;
  for (const [k, v] of Object.entries(query)) {
    const reads = Object.hasOwn(QUERY_SETTINGS, k) ? QUERY_SETTINGS[k] : null;
    if (reads ? !reads(v) : !unset(v)) return null;
  }
  const count = countOf(query.perPage, QUERY_PER_PAGE);
  const filter = taxonomyFilter(query.taxQuery);
  if (count === null || filter === undefined || ownWords(b)) return null;
  // Its template and its pages' links: words of its own beside them are the page's text. Its message for no results
  // was taken out before (`withoutListMessages`), so one still here is damaged, and comes as the text it is.
  const inner = innerBlocks(b);
  const templates = inner.filter((x) => x.name === 'post-template');
  if (templates.length !== 1 || inner.some((x) => !['post-template', 'query-pagination', 'spacer'].includes(x.name))) return null;
  const shown = allInner(templates[0]);
  if (!shown.some((x) => x.name === 'post-title') || shown.some((x) => !TEMPLATE_BLOCKS.has(x.name) || ownWords(x))) return null;
  const has = (...names: string[]) => shown.some((x) => names.includes(x.name));
  // A grid as its template lays it out, or as older editors kept it on the loop (`displayLayout`).
  const layout = record(templates[0].attrs.layout);
  const older = record(b.attrs.displayLayout);
  const columns =
    layout?.type === 'grid' ? columnsIn(true, layout.columnCount) : older?.type === 'flex' ? columnsIn(true, older.columns) : null;
  const more = shown.find((x) => x.name === 'read-more');
  return {
    type: 'posts',
    count,
    columns,
    filter,
    paged: inner.some((x) => x.name === 'query-pagination'),
    // Only a list of every post is WordPress's home query, which puts them first; one of a category or tag is an archive.
    sticky: query.sticky !== 'ignore' && !filter,
    show: {
      image: has('post-featured-image'),
      excerpt: has('post-excerpt'),
      date: has('post-date'),
      author: has('post-author', 'post-author-name'),
      // Its categories: a tag's or another taxonomy's terms the section can't show.
      categories: shown.some((x) => x.name === 'post-terms' && x.attrs.term === 'category'),
      ...(more ? { more: typeof more.attrs.content === 'string' ? more.attrs.content : '' } : {})
    }
  };
}

/**
 * A Latest Posts block as a list of the site's newest posts: of every author, newest first, of one category or none,
 * each its title and, as the block says, its picture, date, author and excerpt. Never one showing each post whole.
 */
function latestPostsOf(b: Block): GutenbergLayout | null {
  const a = b.attrs;
  const count = countOf(a.postsToShow, LATEST_POSTS);
  if (count === null || !unset(a.selectedAuthor) || (a.order !== undefined && a.order !== 'desc')) return null;
  if (a.orderBy !== undefined && a.orderBy !== 'date') return null;
  if (a.displayPostContent === true && a.displayPostContentRadio === 'full_post') return null;
  // Its categories: a list of them (`[{id: 3}]`), or one ID as older editors kept it.
  const cats = a.categories;
  let filter: Extract<GutenbergLayout, { type: 'posts' }>['filter'] = null;
  if (!unset(cats)) {
    const one = Array.isArray(cats) ? (cats.length === 1 ? cats[0] : null) : cats;
    const id = termId(one && typeof one === 'object' ? (one as Record<string, unknown>).id : one);
    if (!id) return null;
    filter = { taxonomy: 'category', id };
  }
  return {
    type: 'posts',
    count,
    // A grid as newer editors lay it out, setting by setting before what older ones kept (`postLayout`, `columns`).
    columns: (record(a.layout)?.type != null ? record(a.layout)!.type === 'grid' : a.postLayout === 'grid')
      ? columnsIn(true, record(a.layout)?.columnCount ?? a.columns)
      : null,
    filter,
    paged: false,
    // Latest Posts lists sticky posts by their date, as the section does.
    sticky: false,
    show: {
      image: a.displayFeaturedImage === true,
      excerpt: a.displayPostContent === true,
      date: a.displayPostDate === true,
      author: a.displayAuthor === true,
      categories: false
    }
  };
}

/** How many posts a Spectra Post Grid shows when it doesn't say (its `postsToShow`). */
const SPECTRA_POSTS = 6;

/**
 * A Spectra Post Grid (#6283) as a list of the site's newest posts: of ordinary posts, newest first, its sticky posts
 * among them by their date (Spectra ignores them), of one category or tag or none, each its title and, as the block
 * says, its picture, date, author, terms, excerpt and a Read more link, each only where its card layout (`layoutConfig`)
 * holds it. Never one of another order, type or offset, or showing each post whole or without its title. Its comment
 * counts aren't shown: a Posts section has none.
 */
function spectraPostGridOf(b: Block): GutenbergLayout | null {
  const a = b.attrs;
  const count = countOf(a.postsToShow, SPECTRA_POSTS);
  if (count === null || innerBlocks(b).length || ownWords(b)) return null;
  if ((a.postType !== undefined && a.postType !== 'post') || (a.order !== undefined && a.order !== 'desc')) return null;
  if (a.orderBy !== undefined && a.orderBy !== 'date') return null;
  // Spectra skips posts only when its offset is on and isn't 0.
  if (a.enableOffset !== undefined && a.enableOffset !== false && !unset(a.postsOffset)) return null;
  // The parts each card shows: all of them unless it names its own. WordPress reads a setting of the wrong type as unset.
  const config = Array.isArray(a.layoutConfig) ? (a.layoutConfig as unknown[]) : null;
  const parts = new Set(
    config === null
      ? ['post-image', 'post-taxonomy', 'post-title', 'post-meta', 'post-excerpt', 'post-button']
      : config.map((x) => (Array.isArray(x) && typeof x[0] === 'string' ? x[0].replace(/^uagb\//, '') : ''))
  );
  if (!parts.has('post-title') || a.displayPostTitle === false) return null;
  const excerpt = parts.has('post-excerpt') && a.displayPostExcerpt !== false;
  if (excerpt && a.displayPostContentRadio === 'full_post') return null;
  const taxonomy = a.taxonomyType === undefined ? 'category' : a.taxonomyType;
  // Its terms show above the title or, by default, among its date and author.
  const terms =
    a.displayPostTaxonomy === true && parts.has(a.displayPostTaxonomyAboveTitle === 'aboveTitle' ? 'post-taxonomy' : 'post-meta');
  // Spectra filters by any term it names, even 0, which lists none: one that isn't words is no setting to WordPress.
  let filter: Extract<GutenbergLayout, { type: 'posts' }>['filter'] = null;
  if (typeof a.categories === 'string' && a.categories !== '') {
    const id = termId(a.categories);
    if (!id || (taxonomy !== 'category' && taxonomy !== 'post_tag')) return null;
    filter = { taxonomy, id };
  }
  // Another taxonomy's terms, shown, a Posts section can't show.
  if (terms && taxonomy !== 'category' && taxonomy !== 'post_tag') return null;
  const columns = a.columns === undefined ? 3 : a.columns;
  return {
    type: 'posts',
    count,
    columns: columnsIn(true, columns),
    filter,
    paged: a.postPagination === true,
    sticky: false,
    show: {
      image: parts.has('post-image') && a.displayPostImage !== false,
      excerpt,
      date: parts.has('post-meta') && a.displayPostDate !== false,
      author: parts.has('post-meta') && a.displayPostAuthor === true,
      categories: terms && taxonomy === 'category',
      ...(parts.has('post-button') && a.displayPostLink !== false ? { more: typeof a.ctaText === 'string' ? a.ctaText : '' } : {})
    }
  };
}

/** A layout block as a layout, or null when it is not one a section holds whole. */
function layoutOf(text: string, b: Block): GutenbergLayout | null {
  if (damaged(b)) return null;
  switch (b.name) {
    case 'cover':
      return coverOf(b);
    case 'group':
      return groupCtaOf(b);
    case 'columns':
      return columnsOf(b);
    case 'media-text':
      return mediaTextOf(text, b);
    case 'buttons':
    case 'button': {
      const buttons = buttonsOf(b);
      return buttons ? { type: 'cta', heading: '', lead: '', buttons } : null;
    }
    case 'query':
      return queryOf(b);
    case 'latest-posts':
      return latestPostsOf(b);
    case 'uagb/post-grid':
      return spectraPostGridOf(b);
    default:
      return null;
  }
}

/**
 * A page's block-editor text as its parts (see SoPart): each layout block a section holds whole as a widget of it,
 * whose HTML is the block's own; the rest as the HTML it was. A group that is no layout of its own is read block by
 * block. Null when the text holds no such layout.
 */
export function gutenbergParts(text: string): SoPart[] | null {
  const blocks = parseBlocks(text);
  if (!blocks) return null;
  const parts: SoPart[] = [];
  let widgets = 0;
  const html = (h: string) => {
    const last = parts[parts.length - 1];
    if (last && 'html' in last) last.html += h;
    else parts.push({ html: h });
  };
  const read = (items: Array<string | Block>) => {
    for (const x of items) {
      if (typeof x === 'string') {
        html(x);
        continue;
      }
      const layout = widgets < MAX_LAYOUT_WIDGETS ? layoutOf(text, x) : null;
      if (layout) {
        widgets++;
        parts.push({ widgets: [{ kind: 'gutenberg', layout, html: blockHtml(text, x) }] });
      }
      // Its own HTML is its wrappers, around the blocks it holds, each read in turn.
      else if (x.name === 'group' && !damaged(x)) read(x.inner);
      else html(blockHtml(text, x));
    }
  };
  read(blocks);
  return widgets ? parts.filter((p) => !('html' in p) || p.html.trim()) : null;
}

// ---------------------------------------------------------------------------
// As a page's sections
// ---------------------------------------------------------------------------

/** The sections a layout fills on a page, or null when the site's design can't hold it as it is: it is then text. */
export function gutenbergSections<L>(layout: GutenbergLayout, r: SectionReader<L>): SoSection[] | null {
  const action = (b: SoButton | null | undefined, label: string, to: string): Record<string, unknown> | null => {
    if (!b) return {};
    if (!b.label) return null;
    if (!b.href) return { [label]: b.label };
    const link = r.link(b.href, b.newTab);
    // A button whose address can't be kept keeps its words in the text, which says so.
    return link ? { [label]: b.label, [to]: link } : null;
  };
  const actions = (buttons: SoButton[], [label1, to1, label2, to2]: [string, string, string, string]) => {
    const one = action(buttons[0], label1, to1);
    const two = action(buttons[1], label2, to2);
    return one && two ? { ...one, ...two } : null;
  };
  switch (layout.type) {
    case 'hero': {
      const heading = r.plain(layout.heading);
      const acts = actions(layout.buttons, ['primaryLabel', 'primaryLink', 'secondaryLabel', 'secondaryLink']);
      if (!heading || !acts) return null;
      const image = layout.picture ? r.image(layout.picture) : null;
      // Under the page's introduction, which holds its title.
      return [
        {
          componentId: image ? 'hero.split' : 'hero.centered',
          props: { heading, headingLevel: 'h2', lead: r.plain(layout.lead), ...acts, ...(image ? { image } : {}) }
        }
      ];
    }
    case 'cta': {
      const acts = actions(layout.buttons, ['primaryLabel', 'primaryLink', 'secondaryLabel', 'secondaryLink']);
      return acts
        ? [{ componentId: 'cta.banner', props: { heading: r.plain(layout.heading), lead: r.plain(layout.lead), ...acts } }]
        : null;
    }
    case 'cards': {
      const items: Array<Record<string, unknown>> = [];
      for (const c of layout.items) {
        const title = r.plain(c.title);
        const act = action(c.button, 'linkLabel', 'link');
        if (!title || !act) return null;
        const image = c.picture ? r.image(c.picture) : null;
        items.push({ title, description: r.plain(c.text), ...(image ? { image } : {}), ...act });
      }
      const n = items.length;
      return [
        {
          componentId: 'features.grid',
          props: { items },
          ...(n === 2 ? { variants: { layout: 'two-columns' } } : n === 4 ? { variants: { layout: 'four-columns' } } : {})
        }
      ];
    }
    case 'posts': {
      // Filled where the page is shown, from the posts the import brings into the blog: a list of none it brings, or of
      // a category or tag none of them is filed under, would show posts the old site's didn't.
      const term = !r.posts ? null : layout.filter ? r.posts.term(layout.filter.taxonomy, layout.filter.id) : '';
      if (term === null) return null;
      const { show } = layout;
      // Its grid shows every post's picture: one that showed none is a list of words.
      const columns = show.image ? layout.columns : null;
      return [
        {
          componentId: POSTS_COMPONENT_ID,
          props: {
            heading: '',
            count: layout.count,
            category: layout.filter?.taxonomy === 'category' ? term : '',
            tag: layout.filter?.taxonomy === 'post_tag' ? term : '',
            ...(columns ? { columns: String(columns) } : {}),
            showExcerpt: show.excerpt,
            showDate: show.date,
            showAuthor: show.author,
            showCategories: show.categories,
            showReadMore: show.more !== undefined,
            // Its own words, else WordPress's.
            ...(show.more !== undefined ? { readMoreLabel: (r.plain(show.more) || 'Read more').slice(0, 80) } : {})
          },
          variants: { layout: columns ? 'grid' : show.image ? 'standard' : 'text' }
        }
      ];
    }
    case 'media': {
      const image = r.image(layout.picture);
      const body: RichText | null = layout.html.trim() ? r.rich(layout.html) : [];
      const acts = actions(layout.buttons, ['actionLabel', 'actionLink', 'linkLabel', 'link']);
      // Its picture is the section's: one the export doesn't list leaves the block in the text, which says so.
      if (!image || !body || !acts) return null;
      return [
        {
          componentId: 'content.media',
          props: { heading: r.plain(layout.heading), body, image, ...acts },
          ...(layout.end ? { variants: { layout: 'media-end' } } : {})
        }
      ];
    }
  }
}
