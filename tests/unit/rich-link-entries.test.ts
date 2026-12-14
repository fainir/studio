/**
 * Edit link in a rich text field (#6297): a link to an entry is shown by the entry's address, which Apply reads back to the
 * same entry, with its name and whether it is a draft said under it, and the entries, drafts too, are offered beside the pages.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { RichPages } from '@shared/richtext';
import { linkFromTarget, linkToTarget } from '@shared/richtext';
import { collectionIndexRoutes, linkRoutes } from '@shared/archives';
import {
  entryLinkHint,
  readsAsStored,
  richLinkEntries,
  richLinkTables,
  shownLinkTarget
} from '../../src/renderer/src/lib/rich-link-entries';
import { run, seoSite } from './fixtures/seo-site';

const site = (): ProjectState =>
  run(seoSite().state, {
    type: 'entry.create',
    collectionId: 'posts',
    entryId: 'en_mug',
    title: 'Blue breakfast mug',
    publishedAt: '2027-03-03',
    draft: true
  });

const pagesOf = (s: ProjectState): RichPages => Object.fromEntries(Object.values(s.pages).map((p) => [p.id, { id: p.id, route: p.route }]));

/** As Apply reads a destination typed into the field. */
const applied = (s: ProjectState, typed: string) =>
  linkFromTarget(typed, pagesOf(s), false, undefined, collectionIndexRoutes(s), linkRoutes(s));

describe('a link to an entry in a rich text field (#6297)', () => {
  it('is shown by the entry’s address, which Apply reads back to the same entry', () => {
    const s = site();
    const route = richLinkEntries(s).find((e) => e.id === 'en_spring')!.route;
    const shown = shownLinkTarget('entry:en_spring', s, pagesOf(s));
    expect(shown).toBe(route);
    const back = applied(s, shown)!;
    expect(back).toEqual({ type: 'entry', target: 'en_spring' });
    // Applied unchanged, the text keeps the relationship to the entry, not its address.
    expect(linkToTarget(back, pagesOf(s))).toBe('entry:en_spring');
  });

  it('keeps the link’s query, and reads a draft’s address back to the draft', () => {
    const s = site();
    const shown = shownLinkTarget('entry:en_mug?ref=home', s, pagesOf(s));
    expect(shown).toMatch(/\/blue-breakfast-mug\/\?ref=home$/);
    expect(applied(s, shown)).toEqual({ type: 'entry', target: 'en_mug', query: '?ref=home' });
  });

  it('leaves a link to an entry the project no longer has, and every other link, as stored', () => {
    const s = site();
    expect(shownLinkTarget('entry:en_gone', s, pagesOf(s))).toBe('entry:en_gone');
    expect(shownLinkTarget('/services/', s, pagesOf(s))).toBe('/services/');
    expect(shownLinkTarget('entry:en_spring', undefined, pagesOf(s))).toBe('entry:en_spring');
  });

  it('offers every entry with a page, drafts too, by its address', () => {
    const s = site();
    const entries = richLinkEntries(s);
    expect(entries.map((e) => e.id).sort()).toEqual(['en_mug', 'en_spring']);
    expect(entries.find((e) => e.id === 'en_mug')).toMatchObject({ title: 'Blue breakfast mug', draft: true });
    for (const e of entries) expect(applied(s, e.route)).toEqual({ type: 'entry', target: e.id });
  });

  it('says which entry the link goes to, and that a draft stops the website export', () => {
    const s = site();
    const spring = richLinkEntries(s).find((e) => e.id === 'en_spring')!;
    expect(entryLinkHint('en_spring', s)).toBe(`Goes to “Spring pottery classes” at ${spring.route}, in ${spring.collection}.`);
    const draft = entryLinkHint('en_mug', s)!;
    expect(draft).toContain('“Blue breakfast mug”');
    expect(draft).toContain('a draft the website leaves out: while anything published links to it, the website export stops');
    expect(entryLinkHint('en_gone', s)).toBeUndefined();
  });

  it('reads destinations against tables worked out once per version of the project', () => {
    const s = site();
    expect(richLinkTables(s)).toBe(richLinkTables(s));
    expect(richLinkEntries(s)).toBe(richLinkEntries(s));
  });

  it('counts an address typed again as unchanged only while it still goes to the stored entry', () => {
    const s = site();
    const routeOf = (id: string) => richLinkEntries(s).find((e) => e.id === id)!.route;
    expect(readsAsStored(routeOf('en_spring'), 'entry:en_spring', s, pagesOf(s))).toBe(true);
    expect(readsAsStored(routeOf('en_mug'), 'entry:en_spring', s, pagesOf(s))).toBe(false);
    expect(readsAsStored('/nowhere/', 'entry:en_spring', s, pagesOf(s))).toBe(false);
    expect(readsAsStored(`${routeOf('en_mug')}?ref=home`, 'entry:en_mug', s, pagesOf(s))).toBe(false);
  });
});
