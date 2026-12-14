import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The Insert gallery's section pictures and the Inspector's style presets both shortened their names to `sp-`: a shared
// `.sp-head` laid the pictures' clipped absolute band over the Inspector's title once both stylesheets had loaded.
const classes = (file: string) =>
  new Set(
    readFileSync(join(__dirname, '../../src/renderer/src', file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .match(/\.sp-[\w-]+/g) ?? []
  );

describe('style presets: class names', () => {
  it('share none with the section pictures', () => {
    const pictures = classes('components/SectionPicture.css');
    expect([...classes('panels/StylePresets.css')].filter((c) => pictures.has(c))).toEqual([]);
  });
});
