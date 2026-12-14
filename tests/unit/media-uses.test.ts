// Issue #5986: a link that downloads a recording or a video is not one of its players. Assets says which of each there
// are before the file is replaced or removed, and after.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations, assetUsages, mediaUses } from '@pipeline/apply';
import type { AssetRecord, EntryDoc, ProjectState } from '@shared/types';
import { mediaUsesPhrase, type MediaUses } from '@shared/media-uses';

vi.stubGlobal('window', {
  builder: { project: { saveLocalState: async () => undefined }, platform: 'darwin' },
  addEventListener: () => undefined,
  removeEventListener: () => undefined
});

type Words = typeof import('../../src/renderer/src/panels/AssetsPanel').FILE_WORDS;
let FILE_WORDS: Words;
let placesOf: typeof import('../../src/renderer/src/panels/AssetsPanel').placesOf;
beforeAll(async () => {
  const load = (path: string) => import(/* @vite-ignore */ path);
  ({ FILE_WORDS, placesOf } = await load('../../src/renderer/src/panels/AssetsPanel'));
});

const file = (id: string, kind: 'audio' | 'video', ext: string, mime: string): AssetRecord => ({
  id,
  name: id,
  file: `static/assets/${id}-1a2b3c4d.${ext}`,
  mime,
  bytes: 10,
  hash: `hash-${id}`,
  kind,
  createdAt: '2026-01-01T00:00:00.000Z'
});

/** A post whose text downloads the file `links` times, and `players` recording fields' values that play it. */
function site(kind: 'audio' | 'video', players: number, links: number): ProjectState {
  const [ext, mime] = kind === 'audio' ? ['mp3', 'audio/mpeg'] : ['mp4', 'video/mp4'];
  const state = applyOperations(createStarterState('blank', 'Studio', false), [
    { type: 'asset.add', asset: file('a_kiln', kind, ext, mime) },
    { type: 'asset.add', asset: file('a_interview', kind, ext, mime) }
  ]).state;
  const link = () => ({ text: 'Download a sample', link: { type: 'document' as const, target: 'a_kiln' } });
  const entry = (id: string, rest: Partial<EntryDoc>): EntryDoc => ({
    schemaVersion: 1,
    id,
    slug: id,
    title: id,
    publishedAt: '2026-01-01',
    draft: false,
    terms: {},
    values: {},
    body: [],
    ...rest
  });
  const entries: Record<string, EntryDoc> = {
    links: entry('links', { body: Array.from({ length: links }, () => ({ type: 'paragraph', content: [link()] })) })
  };
  for (let i = 0; i < players; i++) entries[`play${i}`] = entry(`play${i}`, { values: { clip: { assetId: 'a_kiln' } } });
  state.collections = {
    journal: {
      settings: {
        schemaVersion: 1,
        id: 'journal',
        name: 'Journal',
        singular: 'Entry',
        route: '/journal',
        perPage: 9,
        fields: { clip: { type: 'audio', label: 'Clip' } }
      },
      taxonomies: {},
      entries
    }
  };
  return state;
}

describe('the uses of a recording or a video', () => {
  it('are told apart as players and download links', () => {
    for (const kind of ['audio', 'video'] as const) {
      const s = site(kind, 1, 1);
      expect(mediaUses(s, 'a_kiln')).toEqual({ players: 1, links: 1 });
      expect(assetUsages(s).a_kiln).toBe(2);
      const places = placesOf(s, 'a_kiln');
      expect(places.map((p) => [p.count, p.links]).sort()).toEqual([
        [1, 0],
        [1, 1]
      ]);
    }
    expect(mediaUsesPhrase({ players: 1, links: 1 })).toBe('1 player and 1 download link');
    expect(mediaUsesPhrase({ players: 0, links: 2 })).toBe('2 download links');
  });

  it('name no player where only a link downloads the file', () => {
    const linked: MediaUses = { players: 0, links: 1 };
    for (const words of [FILE_WORDS.audio, FILE_WORDS.video]) {
      const said = [
        words.places(linked),
        words.howOften(linked),
        words.restore(linked),
        words.replaced(linked),
        words.moveTo(linked),
        words.moved(linked, 'kiln', 'interview'),
        words.noMove('interview', linked),
        words.keep(linked, true, true),
        words.keep(linked, false, false),
        words.inPlace(linked, linked)
      ];
      expect(said.join(' ')).not.toMatch(/play/i);
    }
    expect(FILE_WORDS.audio.moved(linked, 'kiln', 'interview')).toBe('The download link to kiln now downloads interview.');
  });

  it('say both where a player and a link use the file, and leave players alone as they were', () => {
    const both: MediaUses = { players: 1, links: 1 };
    const two: MediaUses = { players: 2, links: 0 };
    const audio = FILE_WORDS.audio;
    expect(audio.howOften(both)).toBe('in 1 player and 1 download link');
    expect(audio.moveTo(both)).toBe('Use another recording in 1 player and 1 download link');
    expect(audio.moved(both, 'kiln', 'interview')).toBe('interview replaced kiln in 1 player and 1 download link.');
    expect(audio.keep(both, true, true)).toBe(
      'To remove this recording, replace it in its player and download link, or change them above first.'
    );
    expect(audio.howOften(two)).toBe('2 times');
    expect(audio.moveTo(two)).toBe('Play another recording in all 2 players');
    expect(audio.moved(two, 'kiln', 'interview')).toBe('All 2 players of kiln now play interview.');
  });

  it('are named where removing the file is refused, and both move on replacing it', () => {
    const s = site('audio', 1, 1);
    expect(() => applyOperations(s, [{ type: 'asset.remove', assetId: 'a_kiln' }])).toThrow(
      'This recording is used in 1 player and 1 download link.'
    );
    const moved = applyOperations(s, [{ type: 'asset.replace', assetId: 'a_kiln', withAssetId: 'a_interview' }]).state;
    expect(mediaUses(moved, 'a_interview')).toEqual({ players: 1, links: 1 });
    expect(mediaUses(moved, 'a_kiln')).toEqual({ players: 0, links: 0 });
  });
});
