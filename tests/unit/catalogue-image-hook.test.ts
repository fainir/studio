/**
 * What a picker shows for a catalogue cover (#5062, renderer/src/lib/catalogue-image-shown.ts): an answer only for exactly
 * the ask it answers, so a retry, or a digest asked for again, never draws a blob URL the hook has revoked.
 */
import { describe, expect, it } from 'vitest';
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
