/**
 * A link in an entry's text to a page or entry the project no longer has (#5934): an edit of the text keeps the links it
 * already holds, for the author to replace or remove, and still refuses one it did not have.
 */
import { describe, expect, it } from 'vitest';
import type { LinkValue, ProjectState, RichText } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { withoutUnheldLinks } from '@engine/values';
import { liveBodyFromCopy } from '../../src/renderer/src/lib/post-live';
import { run } from './fixtures/seo-site';

const GONE: LinkValue = { type: 'page', target: 'pg_0eyzw0ef' };
const MENU: LinkValue = { type: 'page', target: 'pg_0eyzw0ef', anchor: 'menu' };
const OTHER: LinkValue = { type: 'page', target: 'pg_never000' };
const ENTRY: LinkValue = { type: 'entry', target: 'en_never000' };

const text = (...links: Array<LinkValue | undefined>): RichText => [
  {
    type: 'p',
    spans: links.flatMap((link, i) => [{ text: `link${i}`, ...(link ? { link } : {}) }, { text: `, then ${i}.` }])
  }
];
const body = (state: ProjectState) => state.collections.posts.entries.en_guide.body as RichText;
const update = (state: ProjectState, next: RichText) =>
  run(state, { type: 'entry.update', collectionId: 'posts', entryId: 'en_guide', body: next });

function site(): ProjectState {
  const state = run(
    createStarterState('blank', 'Port Guide', false),
    { type: 'collection.create', collectionId: 'posts' },
    { type: 'entry.create', collectionId: 'posts', entryId: 'en_guide', title: 'Visiting the port', publishedAt: '2027-03-02' }
  );
  // As a carried post holds it (#5933): references no edit would make, left in the document.
  state.collections.posts.entries.en_guide.body = text(GONE, MENU);
  return state;
}

describe('links to destinations since gone, in an entry’s text', () => {
  it('stay through an edit of the words, and can be replaced one at a time', () => {
    const state = site();
    const home: LinkValue = { type: 'page', target: state.site.homePageId };
    const edited = update(state, [...text(GONE, MENU), { type: 'p', spans: [{ text: 'More.' }] }]);
    expect(body(edited)[0]).toEqual(text(GONE, MENU)[0]);
    const one = update(edited, text(home, MENU));
    expect(body(one)).toEqual(text(home, MENU));
    const both = body(update(one, text(home, home)));
    expect(JSON.stringify(both)).not.toContain('pg_0eyzw0ef');
  });

  it('include entries and collections, in lists too', () => {
    const held: RichText = [
      { type: 'ul', items: [[{ text: 'entry', link: ENTRY }], [{ text: 'posts', link: { type: 'collection', target: 'gone' } }]] }
    ];
    const state = site();
    state.collections.posts.entries.en_guide.body = held;
    const next: RichText = [...held, { type: 'p', spans: [{ text: 'More.' }] }];
    expect(body(update(state, next))).toEqual(next);
    expect(withoutUnheldLinks(held, state, [])).toEqual([{ type: 'ul', items: [[{ text: 'entry' }], [{ text: 'posts' }]] }]);
  });

  it('are put back on the words a Live edit hands back without them', () => {
    const state = site();
    expect(liveBodyFromCopy([{ tag: 'p', children: ['link0, then 0. Now.'] }], state, text(GONE))).toEqual([
      { type: 'p', spans: [{ text: 'link0', link: GONE }, { text: ', then 0. Now.' }] }
    ]);
  });

  it('are refused when the text did not already have them', () => {
    for (const link of [OTHER, ENTRY, { ...GONE, anchor: 'other' }])
      expect(() => update(site(), text(GONE, link))).toThrow(/does not exist/);
  });

  it('are left as words by the writer when the stored text does not have them', () => {
    const state = site();
    expect(withoutUnheldLinks(text(GONE, OTHER, ENTRY), state, body(state))).toEqual([
      { type: 'p', spans: [{ text: 'link0', link: GONE }, { text: ', then 0.link1, then 1.link2, then 2.' }] }
    ]);
    const same = text(GONE, MENU);
    expect(withoutUnheldLinks(same, state, body(state))).toBe(same);
  });
});
