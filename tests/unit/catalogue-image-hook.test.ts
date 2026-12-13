/**
 * What a picker shows for a catalogue cover (#5062, renderer/src/lib/catalogue-image-shown.ts): an answer only for exactly
 * the ask it answers, so a retry, or a digest asked for again, never draws a blob URL the hook has revoked.
 */
import { describe, expect, it } from 'vitest';
import { fillingWidth } from '../../src/renderer/src/lib/catalogue-image-width';
import { catalogueImageShown, nextWidth } from '../../src/renderer/src/lib/catalogue-image-shown';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const url = 'blob:app://editor/1';
const ready = { sha256: A, attempt: 0, image: { state: 'ready' as const, url, first: url } };

describe('a catalogue cover in a picker', () => {
  it('shows the answer to exactly the ask made', () => {
    expect(catalogueImageShown(ready, A, 0)).toEqual({ state: 'ready', url, first: url });
    expect(catalogueImageShown({ ...ready, image: { state: 'offline', reason: 'Offline.' } }, A, 0)).toEqual({
      state: 'offline',
      reason: 'Offline.'
    });
    expect(catalogueImageShown({ ...ready, image: { state: 'failed', reason: 'No.' } }, A, 0)).toEqual({ state: 'failed', reason: 'No.' });
  });

  it('is loading, and drops the old URL, from the render that retries', () => {
    expect(catalogueImageShown(ready, A, 1)).toEqual({ state: 'loading' });
  });

  it('is loading while another digest is asked for, and before any answer', () => {
    expect(catalogueImageShown(ready, B, 0)).toEqual({ state: 'loading' });
    expect(catalogueImageShown(null, A, 0)).toEqual({ state: 'loading' });
  });

  it('says there is no picture when none is listed', () => {
    expect(catalogueImageShown(ready, null, 0)).toEqual({ state: 'failed', reason: 'The theme catalog lists no picture for this.' });
  });
});

describe('the width of a cover a picker draws (#5652)', () => {
  const widths = [640, 1280, 2560].map((width, i) => ({ sha256: 'abc'[i].repeat(64), width }));
  const none = () => false;

  it('is the narrowest that fills its place, and a wider one only once its place needs it', () => {
    const first = nextWidth(widths, 500, null, none);
    expect(first.width).toBe(640);
    expect(nextWidth(widths, 640, first, none)).toBe(first);
    expect(nextWidth(widths, 641, first, none).width).toBe(1280);
    expect(nextWidth(widths, 9000, first, none).width).toBe(2560);
    // Already the widest there is: nothing more to ask for, however much wider its place.
    expect(nextWidth(widths, 9000, widths[2], none)).toBe(widths[2]);
  });

  it('never goes back to a smaller one, even one held, when its place shrinks', () => {
    expect(nextWidth(widths, 200, widths[2], (s) => s === widths[0].sha256)).toBe(widths[2]);
  });

  it('is one held already when that is wide enough', () => {
    expect(nextWidth(widths, 200, null, (s) => s === widths[2].sha256)).toBe(widths[2]);
  });
});

describe('the width that fills a frame (#5652)', () => {
  const widths = [390, 780].map((width, i) => ({ sha256: 'ab'[i].repeat(64), width }));
  const phone = { width: 780, height: 1688 };
  const of = (width: number, height: number, dpr: number) => fillingWidth(widths, { width, height }, dpr, phone).width;

  it('is the same however a fraction of a pixel is rounded, across or down', () => {
    // A phone's cover fitted 423 pixels tall is 195.46 wide: 390 pixels on a 2× display, not a reason to fetch 780.
    expect([of(195, 423, 2), of(196, 423, 2), of(195, 422, 2)]).toEqual([390, 390, 390]);
    expect([of(390, 844, 1), of(391, 845, 1), of(130, 282, 3)]).toEqual([390, 390, 390]);
  });

  it('is the next one once the frame is past that', () => {
    expect([of(198, 428, 2), of(240, 519, 2), of(393, 850, 1)]).toEqual([780, 780, 780]);
    // Taller than the picture's shape, it is drawn to the frame's height and cut at its sides.
    expect(of(100, 844, 2)).toBe(780);
    // Across alone, for a whole page as tall as it comes.
    expect(fillingWidth(widths, { width: 195, height: 9000 }, 2).width).toBe(390);
  });
});
