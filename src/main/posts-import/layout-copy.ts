/**
 * Whether an item's text is still the copy a page builder writes of its layout (#6319). Elementor and SiteOrigin Page
 * Builder keep a layout apart from the item's text and write the text from it each time they save, so every word the
 * layout shows is in it, in the same order within each line. Text that lacks some of them was written since, by
 * something else: while the builder runs, WordPress still shows the layout, and once it is turned off, the text. An
 * export that doesn't say which builders the site runs can't tell which of the two the old site showed.
 *
 * Only what the layout says and the text lacks counts: a builder's copy holds more than the import reads of the layout
 * (the widgets it can't bring, what the layout hides), never less. Words are compared without their case or the marks
 * between them, a currency's sign being a word of its own; two words run together in one are the same as the two apart,
 * as a builder's copy may join them where it takes a layout's tags out.
 */
import { decodeEntities } from '@shared/html-entities';
import { clipAtWord } from '@shared/clip-text';
import { shortcodeParts, widgetHtml, type SoPart } from './siteorigin';

/** The words either side of one the text lacks that a note quotes, and the longest each quote is. */
const AROUND = 8;
const QUOTE_CHARS = 200;
/** Tags within a line of text, taken out without parting the words either side, as a builder's copy may take them out. */
const INLINE = /^(?:abbr|b|bdi|bdo|cite|code|del|dfn|em|font|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var)$/i;
/** What shows something other than words: text holding one is something, even with no words. */
const SHOWS = /<(?:img|picture|video|audio|iframe|svg|object|embed|canvas)\b/i;

/** A word of some plain text: how it is compared, where it is, and which of the text's lines it is in. */
interface Word {
  key: string;
  at: number;
  end: number;
  line: number;
}

/**
 * HTML's words as plain text, a line for each of its blocks (a link's words a line of their own too). Left out: what
 * scripts and styles hold, comments, a link that shows only its own address, and a button left at Elementor's own
 * label, which the import gives in English where the old site showed it in its own language.
 */
export function layoutPlain(html: string): string {
  const shown = html
    // One never closed runs to the end, as a browser reads it, so each is looked for once.
    .replace(/<(script|style|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<a\b[^<>]*?\shref\s*=\s*"([^"<>]+)"[^<>]*>\s*\1\s*<\/a\s*>/gi, ' ')
    .replace(/<a\b[^<>]*>\s*Click [Hh]ere\s*<\/a\s*>/g, ' ')
    // A shortcode's own tags, which a builder's copy keeps as written where the import leaves them out.
    .replace(/\[\/?[a-z][\w-]*(?:\s[^\]]*)?\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<\/?([a-z][a-z0-9-]*)[^<>]*>|<[^<>]*>/gi, (_m, name?: string) => (name && INLINE.test(name) ? '' : '\n'));
  return decodeEntities(shown, true)
    .normalize('NFKC')
    .replace(/[­​-‍⁠﻿]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function wordsOf(plain: string): Word[] {
  const words: Word[] = [];
  let line = 0;
  for (const m of plain.matchAll(/[\p{L}\p{N}]+|\p{Sc}|\n/gu)) {
    if (m[0] === '\n') line++;
    else words.push({ key: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length, line });
  }
  return words;
}

/** `plain` around word `at`, no further than half a quote either side of it, marked where it goes on. */
function quote(plain: string, words: Word[], at: number): string {
  const i = Math.min(Math.max(at, 0), words.length - 1);
  const half = QUOTE_CHARS / 2;
  let a = Math.max(0, i - AROUND);
  while (a < i && words[i].at - words[a].at > half) a++;
  let b = Math.min(words.length - 1, i + AROUND);
  while (b > i && words[b].end - words[i].end > half) b--;
  const said = clipAtWord(plain.slice(words[a].at, words[b].end).replace(/\n/g, ' '), QUOTE_CHARS);
  return `${a > 0 ? '…' : ''}${said.text}${!said.cut && b < words.length - 1 ? '…' : ''}`;
}

/**
 * What a layout's parts say, as HTML, each widget a block of its own: its words as the import brings them, never the
 * words it gives a picture in its place, which a builder's copy shows the picture for.
 */
const partsHtml = (parts: SoPart[]) =>
  parts
    .map((p) =>
      'html' in p
        ? p.html
        : p.widgets
            .map((w) =>
              widgetHtml(
                w,
                () => ({ src: 'about:blank', alt: '' }),
                (h) => h
              )
            )
            .join('<br>')
    )
    .join('<br>');

/**
 * Where the layout a page builder keeps apart from an item's text (`layout`, its parts as the import reads them) says
 * something the item's text (`content`, its HTML) doesn't, as wordsDiffer says. The text's Page Builder widgets are
 * read from the settings it keeps of them, as Page Builder writes them into its copy.
 */
export function layoutCopyDiffers(layout: SoPart[], content: string): { layout: string; text: string } | null {
  return wordsDiffer(partsHtml(layout), partsHtml(shortcodeParts(content) ?? [{ html: content }]));
}

/**
 * Where HTML `layout` says something HTML `text` doesn't, or says two of its words of a line in another order: the
 * layout's words around the first such word, and the text's from where it says what comes before it (empty for text
 * with no words, only pictures). Null when the text holds every word the layout shows, when the layout has no words,
 * or when the text is empty: text left empty is no copy to differ from.
 */
export function wordsDiffer(layout: string, text: string): { layout: string; text: string } | null {
  const shown = layoutPlain(layout);
  const copy = layoutPlain(text);
  const ours = wordsOf(shown);
  const theirs = wordsOf(copy);
  if (!ours.length) return null;
  if (!theirs.length) return SHOWS.test(text) ? { layout: quote(shown, ours, 0), text: '' } : null;
  const keys = new Set(theirs.map((w) => w.key));
  // The text's words side by side, and two and three of them run together, for a word of the layout the text splits.
  const pairs = new Set<string>();
  const joined = new Set<string>();
  for (let i = 0; i + 1 < theirs.length; i++) {
    pairs.add(`${theirs[i].key} ${theirs[i + 1].key}`);
    joined.add(theirs[i].key + theirs[i + 1].key);
    if (i + 2 < theirs.length) joined.add(theirs[i].key + theirs[i + 1].key + theirs[i + 2].key);
  }
  const key = (i: number) => ours[i]?.key ?? '';
  const held = (i: number) =>
    keys.has(key(i)) ||
    joined.has(key(i)) ||
    // The text running it together with the word before or after it.
    (i > 0 && keys.has(key(i - 1) + key(i))) ||
    (i + 1 < ours.length && keys.has(key(i) + key(i + 1))) ||
    (i > 0 && i + 1 < ours.length && keys.has(key(i - 1) + key(i) + key(i + 1)));
  // A word and the next in its line, side by side in the text too, unless the text holds either only run together.
  const inOrder = (i: number) =>
    i + 1 >= ours.length ||
    ours[i + 1].line !== ours[i].line ||
    !keys.has(key(i)) ||
    !keys.has(key(i + 1)) ||
    pairs.has(`${key(i)} ${key(i + 1)}`) ||
    keys.has(key(i) + key(i + 1));
  // Its prices in the layout's order, whatever parts them: a price the text gives elsewhere differs too.
  let p = 0;
  const moved = (i: number) => {
    const sign = [i - 1, i + 1].some((j) => ours[j]?.line === ours[i].line && /\p{Sc}/u.test(key(j)));
    if (!sign || !/^\p{N}+$/u.test(key(i)) || !keys.has(key(i))) return false;
    while (p < theirs.length && theirs[p].key !== key(i)) p++;
    return p++ >= theirs.length;
  };
  const missing = ours.findIndex((_, i) => !held(i) || !inOrder(i) || moved(i));
  if (missing < 0) return null;
  // The text from where it says what comes just before: the two words before it together, else the one; else its start.
  const before = [key(missing - 2), key(missing - 1)].filter(Boolean);
  let at = -1;
  for (let n = before.length; n > 0 && at < 0; n--) {
    const run = before.slice(before.length - n);
    at = theirs.findIndex((_, j) => run.every((k, d) => theirs[j + d]?.key === k));
    if (at >= 0) at += n;
  }
  return { layout: quote(shown, ours, missing), text: quote(copy, theirs, at < 0 ? AROUND : at) };
}
