/** The font stack an editor sample is drawn with (#5906): the project's imported files, and its theme's fonts. */
import { describe, expect, it } from 'vitest';
import { previewStack } from '../../src/renderer/src/lib/preview-stack';

const only = (aliases: Record<string, string>) => (family: string) => aliases[family] ?? null;
const none = only({});
const theme = only({ 'lora variable': 'theme-lora', serif: 'theme-serif' });

describe('previewStack', () => {
  it('swaps a theme font for the name it is loaded under, keeping the rest of the stack', () => {
    expect(previewStack("'Lora Variable', Georgia, serif", none, theme)).toBe('theme-lora, Georgia, serif');
  });

  it('draws a family that is both imported and the theme’s in the imported files, then the theme’s', () => {
    expect(previewStack("'Lora Variable', serif", only({ 'lora variable': 'mine' }), theme)).toBe('mine, theme-lora, serif');
  });

  it('leaves a generic keyword and a font with no face, and swaps a font named like a keyword when quoted', () => {
    expect(previewStack("'Playfair Display Variable', serif", none, theme)).toBe("'Playfair Display Variable', serif");
    expect(previewStack("'Serif', serif", none, theme)).toBe('theme-serif, serif');
  });

  it('reads a quoted name with a comma in it as one family', () => {
    for (const quote of ['"', "'"])
      expect(previewStack(`'Lora Variable', ${quote}Mine, Lora Variable${quote}, serif`, none, theme)).toBe(
        `theme-lora, ${quote}Mine, Lora Variable${quote}, serif`
      );
  });
});
