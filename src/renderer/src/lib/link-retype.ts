/**
 * Words put over a chosen link's label stay on the link (#6317). Chromium keeps only the first character typed over a
 * link's last words on it, and none of a whole insert, so the writer puts them in itself: into the link, and on with
 * it for as long as the caret stays at its end. Moving the caret there deliberately (a key, the mouse, a command) ends
 * it, and words typed after that go outside the link as the browser has them.
 */
import type { RichSpan } from '@shared/types';
import { coveredText, heldLink, linkParts } from './post-dom';

/** Words put on a link, with the marks they bring. */
type Words = Array<Pick<RichSpan, 'text' | 'strong' | 'em' | 'code'>>;

/** The text node whose end is the end of the label being retyped. One at a time: only the text with the caret has any. */
let pending: { root: HTMLElement; text: Text } | null = null;

/** Where words put in now go: in place of `text`'s words from `from`, and of the rest of `range`. */
interface Place {
  text: Text;
  from: number;
  range: Range | null;
  link: HTMLAnchorElement;
  /** The link's later parts, gone with their words. */
  parts: Element[];
}

/** End the retyping: the caret was moved, or something other than typing is about to happen. */
export function endRetype(): void {
  pending = null;
}

/** A key that moves the caret or ends the line ends the retyping, even where the caret has nowhere to move. */
export function retypeKey(key: string): void {
  if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown|Enter|Tab|Escape)$/.test(key)) endRetype();
}

const textsIn = (el: Node): Text[] => {
  const walker = el.ownerDocument!.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  for (let t = walker.nextNode(); t; t = walker.nextNode()) out.push(t as Text);
  return out;
};

/**
 * Where words put in at the selection belong to a link: chosen words that run to the end of one link's label, or the
 * caret at the end of a label being retyped. Null anywhere else, where the browser puts them in.
 */
function place(root: HTMLElement): Place | null {
  const sel = root.ownerDocument.getSelection();
  if (!sel?.rangeCount) return (pending = null);
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return (pending = null);
  if (range.collapsed) {
    const p = pending;
    const link = p?.text.parentElement?.closest<HTMLAnchorElement>('a[href]');
    if (p?.root === root && link && root.contains(link) && sel.anchorNode === p.text && sel.anchorOffset === p.text.length)
      return { text: p.text, from: p.text.length, range: null, link, parts: [] };
    return (pending = null);
  }
  pending = null;
  const held = heldLink(root, range);
  if (!held) return null;
  const [first, last] = linkParts(held);
  const parts: Element[] = [first];
  while (parts[parts.length - 1] !== last && parts[parts.length - 1].nextElementSibling)
    parts.push(parts[parts.length - 1].nextElementSibling!);
  const texts = parts.flatMap(textsIn).filter((t) => t.length);
  const end = texts[texts.length - 1];
  const text = texts.find((t) => coveredText(range, t));
  // Words short of the label's end are typed over inside the link, as the browser does.
  if (!end || !text || range.comparePoint(end, end.length) !== 0) return null;
  const link = text.parentElement?.closest<HTMLAnchorElement>('a[href]');
  if (!link) return null;
  return { text, from: range.startContainer === text ? range.startOffset : 0, range: range.cloneRange(), link, parts };
}

/**
 * The spaces of `text` from `from` on, as the browser types them: a no-break one where a plain one would not show (at an
 * end, or beside another), and a plain one between words, as Find and Replace looks for it.
 */
function settle(text: Text, from: number, previous = ''): void {
  const at = Math.max(0, from - 1);
  const rest = text.data.slice(at).replace(/[  ]/g, (_, i: number) => {
    const before = text.data[at + i - 1] ?? previous;
    const after = text.data[at + i + 1] ?? '';
    return /\S/.test(before) && /\S/.test(after) ? ' ' : ' ';
  });
  text.replaceData(at, text.length - at, rest);
}

function caretAtEnd(root: HTMLElement, text: Text): void {
  root.ownerDocument.getSelection()?.collapse(text, text.length);
  pending = { root, text };
}

function put(root: HTMLElement, at: Place, words: Words): void {
  const { from, range, link, parts } = at;
  let { text } = at;
  if (range) {
    const doc = root.ownerDocument;
    const gone = doc.createRange();
    gone.setStart(text, from);
    const last = parts[parts.length - 1];
    gone.setEnd(last, last.childNodes.length);
    // Spaces chosen past either edge of the link go too, as they would have: never past the link's own line or cell, which
    // a deletion would take out of the list or the table.
    const block = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest('p, li, td, th, h2, h3, h4, pre, figcaption');
    const home = block(link);
    if (block(range.endContainer) === home && range.compareBoundaryPoints(Range.END_TO_END, gone) > 0)
      gone.setEnd(range.endContainer, range.endOffset);
    const before = doc.createRange();
    if (block(range.startContainer) === home) before.setStart(range.startContainer, range.startOffset);
    else before.setStart(text, from);
    before.setEnd(text, from);
    gone.deleteContents();
    if (!before.collapsed) before.deleteContents();
    for (const part of parts) if (!part.contains(text) && !part.textContent) part.remove();
  }
  // The label's own marks, which words in a node of their own take too.
  const own: Element[] = [];
  for (let el = text.parentElement; el && el.tagName !== 'A'; el = el.parentElement) own.push(el);
  let apart = false;
  for (const word of words) {
    const marks = (['strong', 'em', 'code'] as const).filter((mark) => word[mark]);
    if (!marks.length && !apart) {
      const start = text.length;
      text.appendData(word.text);
      settle(text, start);
      continue;
    }
    // Marked words, and the words after them, each go in a node of their own, after the words before them and still in
    // the link.
    apart = true;
    // The space the words before ended on is between words now.
    if (/\S\u00a0$/.test(text.data) && /^\S/.test(word.text)) text.replaceData(text.length - 1, 1, ' ');
    const next = root.ownerDocument.createTextNode(word.text);
    const wrappers = [...marks.map((mark) => root.ownerDocument.createElement(mark)), ...own.map((el) => el.cloneNode(false))];
    const marked = wrappers.reduce<Node>((inner, wrapper) => {
      wrapper.appendChild(inner);
      return wrapper;
    }, next);
    let outer: Element | Text = text;
    while (outer.parentElement && outer.parentElement.tagName !== 'A') outer = outer.parentElement;
    outer.after(marked);
    settle(next, 0, text.data.slice(-1));
    text = next;
  }
  caretAtEnd(root, text);
}

/** `words` put on the link at the selection, as a function that does it; null when no link's label is being replaced. */
export function retypeWords(root: HTMLElement, words: string | Words): (() => void) | null {
  const list = typeof words === 'string' ? [{ text: words }] : words;
  if (!list.some((w) => w.text) || list.some((w) => /[\n\r\t]/.test(w.text))) return null;
  const at = place(root);
  return at ? () => put(root, at, list) : null;
}

/**
 * The input a `beforeinput` event is about to make, where it belongs to a link's label, as a function that makes it; null
 * when the browser's own is right. It is typing: the writer cancels the event, runs it, and counts it as typed.
 */
export function retypeInput(root: HTMLElement, e: InputEvent): (() => void) | null {
  const type = e.inputType;
  if (e.isComposing || type === 'insertCompositionText') return null;
  if (type === 'insertText') return retypeWords(root, e.data ?? '');
  if (type === 'insertReplacementText') return retypeWords(root, e.data ?? e.dataTransfer?.getData('text/plain') ?? '');
  if (type === 'deleteContentBackward') {
    // A correction stays in the retyping, down to an empty label that the next words go into.
    const at = pending && place(root);
    if (!at || at.range || !at.from) return null;
    const last = [...new Intl.Segmenter().segment(at.text.data)].pop()!;
    return () => {
      at.text.deleteData(last.index, at.text.length - last.index);
      settle(at.text, at.text.length);
      caretAtEnd(root, at.text);
    };
  }
  // A word or a line deleted leaves the caret for place() to judge; anything else ends the retyping.
  if (!type.startsWith('delete')) endRetype();
  return null;
}

/**
 * A composition (IME, a dead key) starting over a link's label or in one being retyped: the browser composes where it
 * likes, and the function returned, called with the words once it has ended, puts them on the link. It says whether it
 * moved them. Null when no link's label is being replaced.
 */
export function composingInLink(root: HTMLElement): ((data: string) => boolean) | null {
  const at = place(root);
  if (!at) return null;
  const template = at.link.cloneNode(false) as HTMLAnchorElement;
  return (data) => {
    pending = null;
    const sel = root.ownerDocument.getSelection();
    const node = sel?.anchorNode;
    if (!data || !sel?.isCollapsed || node?.nodeType !== Node.TEXT_NODE || !root.contains(node)) return false;
    const composed = node as Text;
    const from = sel.anchorOffset - data.length;
    if (from < 0 || composed.data.slice(from, sel.anchorOffset) !== data) return false;
    if (composed.parentElement?.closest('a[href]')) {
      if (sel.anchorOffset === composed.length) pending = { root, text: composed };
      return false;
    }
    if (root.contains(at.text) && at.text.parentElement?.closest('a[href]')) {
      composed.deleteData(from, data.length);
      at.text.appendData(data);
      caretAtEnd(root, at.text);
      return true;
    }
    // The browser took the link away with its words: it goes back round the new ones.
    const words = composed.splitText(from);
    words.splitText(data.length);
    words.replaceWith(template);
    template.appendChild(words);
    caretAtEnd(root, words);
    return true;
  };
}
