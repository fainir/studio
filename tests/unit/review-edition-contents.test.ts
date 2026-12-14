import { describe, expect, it } from 'vitest';
import { editionContents, type ReviewEditionManifest } from '../../src/shared/review-edition';

const edition = (titles: string[], widths: Array<[string, number]>): ReviewEditionManifest =>
  ({
    routes: titles.map((title) => ({ route: `/${title.toLowerCase()}/`, title })),
    widths: widths.map(([label, width]) => ({ label, width }))
  }) as ReviewEditionManifest;

describe('editionContents (#5827)', () => {
  it('tells editions of different pages and widths apart', () => {
    const phoneAbout = editionContents(edition(['About'], [['Phone', 390]]));
    const phoneWork = editionContents(edition(['Work'], [['Phone', 390]]));
    const desktopAbout = editionContents(edition(['About'], [['Desktop', 1280]]));
    expect(phoneAbout).toBe('About at Phone (390px)');
    expect(new Set([phoneAbout, phoneWork, desktopAbout]).size).toBe(3);
  });

  it('joins several pages and widths in words and counts the rest', () => {
    expect(
      editionContents(
        edition(
          ['A', 'B'],
          [
            ['Phone', 390],
            ['Desktop', 1280]
          ]
        )
      )
    ).toBe('A and B at Phone (390px) and Desktop (1280px)');
    expect(editionContents(edition(['A', 'B', 'C', 'D', 'E'], [['Phone', 390]]))).toBe('A, B, C and 2 more at Phone (390px)');
  });

  it('falls back to the address for an untitled page', () => {
    const m = edition([''], [['', 700]]);
    m.routes[0].route = '/untitled/';
    expect(editionContents(m)).toBe('/untitled/ at 700px');
  });
});
