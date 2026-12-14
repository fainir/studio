/** The folder suggested for a redesigned copy (#5929): the site's own name, kept, with the theme's after it. */
import { describe, expect, it } from 'vitest';
import { isProjectFolderName, redesignFolderName } from '@shared/project-name';

describe('redesignFolderName (#5929)', () => {
  it('names the folder after the site and the theme, and numbers it from the second copy on', () => {
    expect(redesignFolderName('The Monday Loaf', 'Foundation')).toBe('the-monday-loaf-foundation');
    expect(redesignFolderName('The Monday Loaf', 'Foundation', 2)).toBe('the-monday-loaf-foundation-2');
    expect(redesignFolderName('日本語サイト', 'Foundation')).toBe('日本語サイト-foundation');
    expect(redesignFolderName('🌸🌸', 'Foundation')).toBe('website-foundation');
    expect(redesignFolderName('Con', '🌸')).toBe('con-site-redesign');
  });

  it('cuts a long name at the site’s words, never what tells the copy apart', () => {
    const long = 'Kowhai Garden Supplies and Landscaping Co-operative of Greater Wellington';
    expect(redesignFolderName(long, 'Foundation', 12)).toBe('kowhai-garden-supplies-and-landscaping-co-foundation-12');
    for (const name of [long, 'x'.repeat(80), 'サ'.repeat(80), 'ΚΌΣΜΟΣ '.repeat(12), '𠮷'.repeat(80)])
      for (const theme of ['Foundation', 'A theme with a very long name of its own', 'テーマ'.repeat(20)]) {
        const folders = [1, 2, 200].map((copy) => redesignFolderName(name, theme, copy));
        expect(new Set(folders).size).toBe(3);
        for (const folder of folders) expect(isProjectFolderName(folder), folder).toBe(true);
        expect(folders[2]).toMatch(/.-200$/);
      }
    // A theme's name cut inside a Greek word, whose sigma then ends it, keeps the site's name before it.
    expect(redesignFolderName('The Monday Loaf', `${'α'.repeat(23)}σα`)).toBe(`the-monday-loaf-${'α'.repeat(23)}ς`);
  });

  it('tells a folder’s name from a path or a hidden folder', () => {
    for (const bad of ['', '.', '..', '../out', 'a/b', 'a\\b', '/abs', '.hidden', 'Upper', 'con', 'trailing-'])
      expect(isProjectFolderName(bad), bad).toBe(false);
  });
});
