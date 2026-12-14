/** How a first run's grid of designs is chosen (WelcomeDesigns' useFirstRunLayout), apart from the DOM it measures. */

/** A first run's grid: how many designs a row, and how many rows. */
export interface FirstRunLayout {
  cols: 2 | 3 | 4;
  rows: 1 | 2 | 3;
}

/** The fewest columns a first run's grid takes at `width`: pictures large enough to judge a design by. */
export function firstRunCols(width: number): 2 | 3 | 4 {
  return width < 736 ? 2 : width < 1060 ? 3 : 4;
}

/**
 * The grid a first run shows, from the room the pane has: as few columns as its width allows (firstRunCols), more
 * when that is what lets two rows fit above the foot of the designs (the way to the rest and to a blank site), and one
 * row of at least three only when no two rows fit at all. A grid four a row (a large monitor) takes a third row when it
 * fits too, so a tall screen shows the catalogue's range rather than an empty band under eight designs. Each candidate is judged by the height its own cards' words
 * would take at its own card width (`caption`), never by the grid on screen, so the choice cannot flip back and forth as
 * a different grid wraps its names differently.
 */
export function chooseFirstRunLayout(
  width: number,
  room: number,
  caption: (cardWidth: number) => number,
  gap: number,
  count?: number
): FirstRunLayout {
  // As many columns as cards of the narrowest width a picture is still read at (FIRST_RUN_CARD_MIN, the grid's own
  // minimum in Welcome.css) fit, so the grid this chooses is always the one CSS draws.
  const fit = Math.max(1, Math.floor((width + gap) / (FIRST_RUN_CARD_MIN + gap)));
  // A catalogue of four designs or fewer (`count`, once known) is one row of all of them wherever they fit side by side
  // (#5807): two a row would leave the last alone under the others, a design that reads as an afterthought.
  if (count !== undefined && count > 0 && count <= 4) {
    const cols = Math.max(3, count) as 3 | 4;
    if (fit >= cols) return { cols, rows: 1 };
  }
  const least = Math.min(firstRunCols(width), fit);
  for (let cols = least; cols <= Math.min(4, fit); cols++) {
    const card = (width - (cols - 1) * gap) / cols;
    const row = card * (10 / 16) + caption(card);
    if (cols === 4 && 3 * row + 2 * gap <= room) return { cols: 4, rows: 3 };
    if (2 * row + gap <= room) return { cols: Math.max(2, cols) as 2 | 3 | 4, rows: 2 };
  }
  return { cols: Math.max(2, Math.min(Math.max(3, least), fit, 4)) as 2 | 3 | 4, rows: 1 };
}

/** The narrowest a first run's card is drawn (Welcome.css, `.welcome-hero .welcome-design-grid`). */
export const FIRST_RUN_CARD_MIN = 176;

/** What sets the height of a card's words: its box, its lines, and the widest name, Preview, kind of site and pages seen. */
export interface CaptionMetrics {
  padBlock: number;
  padInline: number;
  rowGap: number;
  colGap: number;
  nameLine: number;
  kindLine: number;
  pagesLine: number;
  go: number;
  name: number;
  kind: number;
  pages: number;
}

/**
 * The card's words as Welcome.css draws them, with a long name and kind of site ("Restaurants, cafés and venues") for
 * the widths: what the places kept while the catalogue is read stand for, so the grid they hold is the one that comes.
 */
export const CAPTION_DEFAULTS: CaptionMetrics = {
  padBlock: 12,
  padInline: 4,
  rowGap: 2,
  colGap: 12,
  nameLine: 22,
  kindLine: 18,
  pagesLine: 17,
  go: 64,
  name: 120,
  kind: 190,
  pages: 200
};

/** How many lines `text` px of words take in `room` px, allowing for the space a line break leaves at a word's end. */
const linesFor = (text: number, room: number) => (text <= room ? 1 : Math.ceil(text / Math.max(1, room * 0.85)));

/** The height of a card's words at `cardWidth`. */
export function captionHeight(m: CaptionMetrics, cardWidth: number): number {
  const content = cardWidth - m.padInline;
  return (
    m.padBlock +
    linesFor(m.name, content - m.go - m.colGap) * m.nameLine +
    m.rowGap +
    linesFor(m.kind, content) * m.kindLine +
    (m.pages > 0 ? m.rowGap + linesFor(m.pages, content) * m.pagesLine : 0)
  );
}
