/**
 * Where the numbered lists of text being edited on a page begin (#5978). A browser that splits a list (Enter on an empty
 * item, an item taken out of it) copies its `start` onto both halves, so the second would count from the same number
 * again. Each list that begins at a number carries a mark of its own, which the browser copies along: the first list in
 * the text with a mark has the number, and any other is what was split off it, which counts on its own from 1. An undo
 * that joins the halves again can keep either of them: one split off that takes in the items of the first as the first
 * goes has its number again. One left when the first was deleted or became something else goes on counting from 1.
 */

/** What a split leaves on both halves: the list's number, and which list it is. */
const MARK = 'data-list-start';
/** On one split off: how many items it had, while the first is in the text; empty once the first has gone without it. */
const OFF = 'data-list-split';

/** As much of an element as this needs, so the editor's window and the preview's bridge share it. */
interface ListElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  children: { length: number };
}

let marked = 0;

/** Give each numbered list under `root` the number it begins at, after any change to the text. */
export function settleListStarts(root: { querySelectorAll(selector: string): Iterable<ListElement> }): void {
  const seen = new Set<string>();
  const splitOff = (list: ListElement, items: string) => {
    if (list.getAttribute('start') !== null) list.removeAttribute('start');
    if (list.getAttribute(OFF) !== items) list.setAttribute(OFF, items);
  };
  for (const list of root.querySelectorAll(`ol[start], ol[${MARK}]`)) {
    const start = list.getAttribute('start');
    const mark = list.getAttribute(MARK);
    if (mark === null) {
      const own = `${start}:${++marked}`;
      list.setAttribute(MARK, own);
      seen.add(own);
    } else if (seen.has(mark)) splitOff(list, String(list.children.length));
    else {
      const items = list.getAttribute(OFF);
      if (items !== null && (items === '' || list.children.length <= Number(items))) {
        splitOff(list, '');
        continue;
      }
      if (items !== null) list.removeAttribute(OFF);
      seen.add(mark);
      const number = mark.slice(0, mark.indexOf(':'));
      if (start !== number) list.setAttribute('start', number);
    }
  }
}

/** Where `list` says it begins, as rich text keeps it, or undefined. */
export function listStart(list: Pick<ListElement, 'getAttribute'>): number | undefined {
  const start = wholeNumber(list.getAttribute('start'));
  return start !== null && start >= 0 && start <= 999_999_999 ? start : undefined;
}

/** An attribute's whole number as HTML reads one: what follows the digits is nothing, and no digits are no number. */
export function wholeNumber(v: string | null | undefined): number | null {
  const m = /^[ \t\r\n\f]*([+-]?\d+)/.exec(v ?? '');
  return m && Number(m[1]);
}

type ListKind = 'ul' | 'ol' | 'check';

/**
 * The numbers of a text's numbered lists, followed block by block as a page draws them: a list one level deeper is
 * inside the last item above it, and the items after it at that level go on in the same list.
 */
export class ListNumbers {
  private open: Array<{ type: ListKind; next: number }> = [];
  /** The text after this goes on from none of the lists so far. */
  reset(): void {
    this.open = [];
  }
  /** Whether items of `type` at `depth` go on in a list that is still open. */
  goesOn(type: ListKind, depth: number): boolean {
    return this.open[depth]?.type === type;
  }
  /** The number the next item of a numbered list at `depth` has, unless its block says where it begins. */
  next(depth: number): number {
    return this.goesOn('ol', depth) ? this.open[depth].next : 1;
  }
  /** Take in a list block; the number its first item has. */
  add(b: { type: ListKind; depth?: number; start?: number; items: { length: number } }): number {
    const depth = Math.min(b.depth ?? 0, this.open.length);
    const first = b.type === 'ol' ? (b.start ?? this.next(depth)) : 1;
    this.open.length = Math.min(this.open.length, depth);
    this.open.push({ type: b.type, next: first + b.items.length });
    return first;
  }
}
