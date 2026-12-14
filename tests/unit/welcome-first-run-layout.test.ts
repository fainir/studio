/**
 * The grid a first run shows (first-run-layout.ts, used by WelcomeDesigns): two rows whenever they fit above the foot, a third
 * when the grid runs four a row and that fits too, one row of at least three otherwise, never more columns than a card's floor allows, and a choice that depends on the room
 * alone, never on the grid already drawn (each candidate's words judged at its own card width).
 */
import { describe, expect, it } from 'vitest';
import {
  CAPTION_DEFAULTS,
  FIRST_RUN_CARD_MIN,
  captionHeight,
  chooseFirstRunLayout
} from '../../src/renderer/src/components/first-run-layout';

const GAP = 16;
const caption = (card: number) => captionHeight(CAPTION_DEFAULTS, card);
/** Two rows of `cols` cards in `width`, with their words. */
const twoRows = (width: number, cols: number) => rows(width, cols, 2);
/** `n` rows of `cols` cards in `width`, with their words. */
const rows = (width: number, cols: number, n: number) => {
  const card = (width - (cols - 1) * GAP) / cols;
  return n * (card * (10 / 16) + caption(card)) + (n - 1) * GAP;
};

describe('a first run’s grid', () => {
  it('shows two rows of three when they fit, and one row when they do not', () => {
    const width = 900;
    expect(chooseFirstRunLayout(width, twoRows(width, 3), caption, GAP)).toEqual({ cols: 3, rows: 2 });
    expect(chooseFirstRunLayout(width, 300, caption, GAP)).toEqual({ cols: 3, rows: 1 });
  });

  it('takes a fourth column when that is what lets a second row fit', () => {
    const width = 1000;
    const room = twoRows(width, 4);
    expect(room).toBeLessThan(twoRows(width, 3));
    expect(chooseFirstRunLayout(width, room, caption, GAP)).toEqual({ cols: 4, rows: 2 });
  });

  it('never chooses more columns than cards of the floor width fit', () => {
    const width = 3 * FIRST_RUN_CARD_MIN + 2 * GAP;
    for (const room of [200, 400, 800, 2000]) expect(chooseFirstRunLayout(width, room, caption, GAP).cols).toBeLessThanOrEqual(3);
  });

  it('judges each candidate by its own card width, so the answer for a room never changes', () => {
    // A narrower card wraps its words onto more lines: the caption grows as the card shrinks.
    expect(caption(FIRST_RUN_CARD_MIN)).toBeGreaterThan(caption(320));
    const width = 796;
    for (let room = 300; room <= 700; room += 7) {
      const once = chooseFirstRunLayout(width, room, caption, GAP);
      expect(chooseFirstRunLayout(width, room, caption, GAP)).toEqual(once);
    }
  });

  it('takes a third row of four when a large monitor has the room, and never a third row of three', () => {
    const width = 1560;
    expect(chooseFirstRunLayout(width, rows(width, 4, 3), caption, GAP)).toEqual({ cols: 4, rows: 3 });
    expect(chooseFirstRunLayout(width, rows(width, 4, 3) - 1, caption, GAP)).toEqual({ cols: 4, rows: 2 });
    for (const room of [rows(900, 3, 3), 5000]) expect(chooseFirstRunLayout(900, room, caption, GAP).rows).toBeLessThanOrEqual(2);
  });

  it('shows a catalogue of four designs or fewer as one row wherever they fit side by side (#5807)', () => {
    // 660px is under the 2-column switch: without the count, two rows of two, the third design alone under the others.
    const width = 660;
    expect(chooseFirstRunLayout(width, 5000, caption, GAP)).toEqual({ cols: 2, rows: 2 });
    for (const room of [200, 5000]) expect(chooseFirstRunLayout(width, room, caption, GAP, 3)).toEqual({ cols: 3, rows: 1 });
    // Two designs keep three places, so neither card is stretched; four take four when four fit.
    expect(chooseFirstRunLayout(width, 5000, caption, GAP, 2)).toEqual({ cols: 3, rows: 1 });
    expect(chooseFirstRunLayout(900, 5000, caption, GAP, 4)).toEqual({ cols: 4, rows: 1 });
    // Four that don't fit side by side, and a longer catalogue, are laid out by the room as before.
    expect(chooseFirstRunLayout(width, 5000, caption, GAP, 4)).toEqual(chooseFirstRunLayout(width, 5000, caption, GAP));
    expect(chooseFirstRunLayout(900, twoRows(900, 3), caption, GAP, 9)).toEqual({ cols: 3, rows: 2 });
  });

  it('allows for a card’s name and kind of site, and a kind that wraps on a narrow card', () => {
    const wide = captionHeight(CAPTION_DEFAULTS, 400);
    expect(wide).toBe(CAPTION_DEFAULTS.padBlock + CAPTION_DEFAULTS.nameLine + CAPTION_DEFAULTS.rowGap + CAPTION_DEFAULTS.kindLine);
    expect(captionHeight(CAPTION_DEFAULTS, 120)).toBeGreaterThan(wide);
  });
});
