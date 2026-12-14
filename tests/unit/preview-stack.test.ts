/** The font stack an editor sample is drawn with (#5906): the project's imported families first, then its theme's fonts. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/src/store', () => ({ api: {}, useStore: () => null }));

const { previewStack } = await import('../../src/renderer/src/lib/editor-fonts');
const theme = (family: string) => (family === 'lora variable' || family === 'serif face' ? `alias-${family.split(' ')[0]}` : null);

describe('previewStack', () => {
  it('swaps a theme font for the name it is loaded under, keeping the rest of the stack', () => {
    expect(previewStack("'Lora Variable', Georgia, serif", new Set(), theme)).toBe('alias-lora, Georgia, serif');
  });

  it('draws an imported family in the imported files where the theme ships the same name', () => {
    expect(previewStack("'Lora Variable', serif", new Set(['lora variable']), theme)).toBe('__so-family-1, serif');
  });

  it('reads a quoted name with a comma in it as one family', () => {
    expect(previewStack(`"Lora Variable", "Mine, Lora Variable", serif`, new Set(), theme)).toBe(
      'alias-lora, "Mine, Lora Variable", serif'
    );
  });

  it('leaves a generic keyword, and a font whose face has not loaded', () => {
    expect(previewStack("'Playfair Display Variable', serif", new Set(['serif']), theme)).toBe("'Playfair Display Variable', serif");
  });
});
