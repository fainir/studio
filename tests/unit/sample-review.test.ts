// Project health's sample content as it is listed for reading (#5886): a placement's name said once, a list item's
// fields together, and each sample photo carrying the asset it shows.
import { describe, expect, it } from 'vitest';
import type { AssetRecord, ProjectState } from '@shared/types';
import { createStarterState, themeSamples } from '@catalogue/starters';
import { validateState } from '@pipeline/validate';
import { isSampleFinding, samplePlace } from '@pipeline/sample-content';
import { sampleInventory, splitQuotedName } from '../../src/renderer/src/lib/sample-review';

/** The Business starter with its sample photos in the library, as a new project made with them has. */
function business(): ProjectState {
  const s = createStarterState('business', 'Test Studio', true);
  for (const a of themeSamples('foundation'))
    s.assets.assets[a.id] = {
      id: a.id,
      name: a.name,
      kind: 'image',
      file: `static/assets/${a.id}.webp`,
      mime: 'image/webp',
      width: 1600,
      height: 1067,
      bytes: 1000
    } as unknown as AssetRecord;
  return s;
}

describe('splitQuotedName', () => {
  it('drops the quoted words when an item already says them, in full or as the name cuts them short', () => {
    expect(splitQuotedName('Process steps “What happens next”', ['What happens next'])).toEqual({ kind: 'Process steps', words: null });
    expect(splitQuotedName('Shop front “Everyday clothes in…”', ['Everyday clothes in natural fibres'])).toEqual({
      kind: 'Shop front',
      words: null
    });
  });

  it('keeps them when no item says them, and a name with none is its kind', () => {
    expect(splitQuotedName('Shop front “Twill with a weight”', ['Something else'])).toEqual({
      kind: 'Shop front',
      words: 'Twill with a weight'
    });
    expect(splitQuotedName('Split hero', ['Anything'])).toEqual({ kind: 'Split hero', words: null });
  });
});

describe('sampleInventory', () => {
  const s = business();
  const areas = sampleInventory(s, validateState(s).filter(isSampleFinding));
  const items = areas.flatMap((a) => a.sections.flatMap((sec) => sec.items));

  it('names each sample photo by the asset it shows, so Project health can show the picture', () => {
    const photos = items.filter((it) => it.photo);
    expect(photos.length).toBeGreaterThan(0);
    for (const it of photos) expect(Object.hasOwn(s.assets.assets, it.photo!)).toBe(true);
  });

  it('lists a list item’s fields together, never all the titles and then all the pictures', () => {
    let checked = 0;
    for (const sec of areas.flatMap((a) => a.sections)) {
      const keys = sec.items.map((it) => {
        const at = samplePlace(it.d);
        return at?.kind === 'prop' && at.itemId ? `${at.nodeId}:${at.prop}:${at.itemId}` : null;
      });
      // Each list item's run is unbroken: once another starts, it never comes back.
      const done = new Set<string>();
      keys.forEach((k, i) => {
        if (!k) return;
        if (i > 0 && keys[i - 1] !== k) {
          expect(done.has(k)).toBe(false);
          checked++;
        }
        done.add(k);
      });
    }
    expect(checked).toBeGreaterThan(0);
  });
});
