/**
 * Where the numbered lists of text being edited on a page begin (#5978). A browser that splits a list (Enter on an empty
 * item, an item taken out of it) copies its `start` onto both halves, so the second would count from the same number
 * again. Each list that begins at a number carries a mark of its own, which the browser copies along: the first list in
 * the text with a mark has the number, and any other is what was split off it, which counts on its own from 1. The mark
 * holds the number, so an undo that joins the halves again brings it back whichever of them it keeps.
 */

/** What a split leaves on both halves: the list's number, and which list it is. */
const MARK = 'data-list-start';

/** As much of an element as this needs, so the editor's window and the preview's bridge share it. */
interface ListElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

let marked = 0;

/** Give each numbered list under `root` the number it begins at, after any change to the text. */
export function settleListStarts(root: { querySelectorAll(selector: string): Iterable<ListElement> }): void {
  const seen = new Set<string>();
  for (const list of root.querySelectorAll(`ol[start], ol[${MARK}]`)) {
    const start = list.getAttribute('start');
    const mark = list.getAttribute(MARK);
    if (mark === null) {
      const own = `${start}:${++marked}`;
      list.setAttribute(MARK, own);
      seen.add(own);
    } else if (seen.has(mark)) {
      if (start !== null) list.removeAttribute('start');
    } else {
      seen.add(mark);
      const number = mark.slice(0, mark.indexOf(':'));
      if (start !== number) list.setAttribute('start', number);
    }
  }
}

/** Where `list` says it begins, as rich text keeps it, or undefined. */
export function listStart(list: Pick<ListElement, 'getAttribute'>): number | undefined {
  const start = list.getAttribute('start');
  return start !== null && /^\s*\d{1,9}\s*$/.test(start) ? Number(start) : undefined;
}
