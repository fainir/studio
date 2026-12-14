/**
 * Whether an item's text is still the copy a page builder writes of its layout (#6319). Elementor and SiteOrigin Page
 * Builder keep a layout apart from the item's text and write the text from it each time they save, so every word the
 * layout shows is in it. Text that lacks some of them was written since, by something else: while the builder runs,
 * WordPress still shows the layout, and once it is turned off, the text. An export that doesn't say which builders the
 * site runs can't tell which of the two the old site showed.
 *
 * Only what the layout says and the text lacks counts: a builder's copy holds more than the import reads of the layout
 * (the widgets it can't bring, what the layout hides), never less. Words are compared without their case or the marks
 * between them, and two words run together in one are the same as the two apart, as a builder's copy may join them
 * where it takes a layout's tags out.
 */
import { decodeEntities } from '@shared/html-entities';
import { clipAtWord } from '@shared/clip-text';
import { shortcodeParts, widgetHtml, type SoPart } from './siteorigin';

/** The words either side of one the text lacks that a note quotes, and the longest each quote is. */
const AROUND = 8;
const QUOTE_CHARS = 200;

/** A word of some plain text: where it is, and how it is compared. */
interface Word {
  key: string;
  at: number;
  end: number;
}

/**
 * HTML's words as plain text: what scripts and styles hold, comments, and a link that shows only its own address left
 * out, which a builder's copy shows nothing for where the import has no other words for it.
 */
export function layoutPlain(html: string): string {
  const shown = html
    // One never closed runs to the end, as a browser reads it, so each is looked for once.
    .replace(/<(script|style|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<a\b[^<>]*?\shref\s*=\s*"([^"<>]*)"[^<>]*>\s*\1\s*<\/a\s*>/gi, ' ')
    .replace(/<[^<>]*>/g, ' ');
  return decodeEntities(shown, true)
    .normalize('NFKC')
    .replace(/[­​-‍⁠﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const wordsOf = (plain: string): Word[] =>
  [...plain.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ key: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length }));

/** `plain` from word `from` to word `to`, marked where it goes on either side. */
function quote(plain: string, words: Word[], from: number, to: number): string {
  const a = Math.max(0, from);
  const b = Math.min(words.length - 1, to);
  const said = clipAtWord(plain.slice(words[a].at, words[b].end), QUOTE_CHARS);
  return `${a > 0 ? '…' : ''}${said.text}${!said.cut && b < words.length - 1 ? '…' : ''}`;
}

/** What a layout's parts say, as HTML: its widgets' words without their pictures, as the import brings them. */
const partsHtml = (parts: SoPart[]) =>
  parts
    .map((p) =>
      'html' in p
        ? p.html
        : p.widgets
            .map((w) =>
              widgetHtml(
                w,
                () => null,
                (h) => h
              )
            )
            .join('\n')
    )
    .join('\n');

/**
 * Where the layout a page builder keeps apart from an item's text (`layout`, its parts as the import reads them) says
 * something the item's text (`content`, its HTML) doesn't, as wordsDiffer says. The text's Page Builder widgets are
 * read from the settings it keeps of them, as Page Builder writes them into its copy.
 */
export function layoutCopyDiffers(layout: SoPart[], content: string): { layout: string; text: string } | null {
  return wordsDiffer(partsHtml(layout), partsHtml(shortcodeParts(content) ?? [{ html: content }]));
}

/**
 * Where HTML `layout` says something HTML `text` doesn't: the layout's words around the first such word, and the
 * text's from where it is said to be. Null when the text holds every word the layout shows, or when either has no words
 * at all: text left empty is no copy to differ from.
 */
export function wordsDiffer(layout: string, text: string): { layout: string; text: string } | null {
  const shown = layoutPlain(layout);
  const copy = layoutPlain(text);
  const ours = wordsOf(shown);
  const theirs = wordsOf(copy);
  if (!ours.length || !theirs.length) return null;
  const keys = new Set(theirs.map((w) => w.key));
  // Two and three of the text's words run together, for a word of the layout the text splits.
  const joined = new Set<string>();
  for (let i = 0; i + 1 < theirs.length; i++) {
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
  const missing = ours.findIndex((_, i) => !held(i));
  if (missing < 0) return null;
  // The text from where it says what comes just before: the two words before it together, else the one; else its start.
  const before = [key(missing - 2), key(missing - 1)].filter(Boolean);
  let at = -1;
  for (let n = before.length; n > 0 && at < 0; n--) {
    const run = before.slice(before.length - n);
    at = theirs.findIndex((_, j) => run.every((k, d) => theirs[j + d]?.key === k));
    if (at >= 0) at += n;
  }
  return {
    layout: quote(shown, ours, missing - AROUND, missing + AROUND),
    text: at < 0 ? quote(copy, theirs, 0, AROUND * 2) : quote(copy, theirs, at - AROUND, at + AROUND)
  };
}
