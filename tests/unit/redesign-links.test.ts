/**
 * Links a redesign carries over (#5933): each goes to the new site's page at the address of the page it went to, and one
 * with no page there keeps where it went, so Project health names it and offers another page, and nothing else an author
 * does to the entry loses it meanwhile.
 */
import { describe, expect, it } from 'vitest';
import type { EntryDoc, LinkValue, ProjectState, RichText } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { blocksSaving, introducedDiagnostics, validateState } from '@pipeline/validate';
import { carryOver } from '@engine/redesign';
import { pageIds } from '@generator/checks';
import { resolveRichText } from '@generator/resolve';
import { linkShown } from '@shared/archives';
import { formerPage, pageAtAddress } from '@shared/former-pages';
import { richTextToMarkdown } from '@shared/richtext';
import { articleLinks } from '../../src/renderer/src/lib/article-links';
import { destinationForDiagnostic } from '../../src/renderer/src/lib/destinations';
import { formerLinkPlaces, repointFormerLinks } from '../../src/renderer/src/lib/former-links';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const site = () => createStarterState('blank', 'Morning Crumb', false);
const at = (s: ProjectState, route: string) => Object.values(s.pages).find((p) => p.route === route)!.id;
const to = (target: string, more: Partial<LinkValue> = {}): LinkValue => ({ type: 'page', target, ...more });
const entry = (s: ProjectState, id = 'en_buns'): EntryDoc => s.collections.notes.entries[id];
const links = (v: unknown): LinkValue[] =>
  v && typeof v === 'object'
    ? [...(typeof (v as LinkValue).target === 'string' ? [v as LinkValue] : []), ...Object.values(v).flatMap((x) => links(x))]
    : [];
const lost = (s: ProjectState) => validateState(s).filter((d) => d.code === 'LINK_BROKEN');

/** A site with a Catering page and a post linking to it and to Home, in its text, its fields and a field's default. */
function old(): ProjectState {
  let s = run(
    site(),
    { type: 'page.create', title: 'Catering and orders', route: '/catering/' },
    { type: 'page.create', title: 'About', route: '/about/' },
    { type: 'collection.create', collectionId: 'notes', name: 'Seasonal notes', route: '/notes/', kind: 'editorial' }
  );
  const catering = at(s, '/catering/');
  const home = s.site.homePageId;
  s = run(s, {
    type: 'collection.update',
    collectionId: 'notes',
    fields: {
      order: { type: 'link', label: 'Order link', default: to(catering) },
      aside: { type: 'richtext', label: 'Aside', default: [] },
      steps: {
        type: 'list',
        label: 'Steps',
        default: [],
        fields: { go: { type: 'link', label: 'Go', default: { type: 'none', target: '' } } }
      }
    }
  } as EditOperation);
  const body: RichText = [
    {
      type: 'p',
      spans: [
        { text: 'Place an ' },
        { text: 'advance ', link: to(catering) },
        { text: 'order', strong: true, link: to(catering) },
        { text: ' or go ' },
        { text: 'home', link: to(home, { newTab: true }) }
      ]
    },
    { type: 'ul', items: [[{ text: 'About us', link: to(at(s, '/about/'), { anchor: 'main' }) }]] }
  ];
  const post = (entryId: string, title: string): EditOperation =>
    ({
      type: 'entry.create',
      collectionId: 'notes',
      entryId,
      title,
      body,
      draft: false,
      values: {
        order: to(home),
        aside: [{ type: 'p', spans: [{ text: 'Cater', link: to(catering) }] }],
        steps: [{ id: 'r1', go: to(home) }]
      }
    }) as EditOperation;
  return run(s, post('en_buns', 'Cardamom buns'), post('en_ryes', 'Rye'));
}

/** `s` redesigned: another project, with a Home and an About of its own (its address in other capitals). */
function redesigned(s: ProjectState, more: EditOperation[] = []) {
  const fresh = run(site(), { type: 'page.create', title: 'Our story', route: '/about/' }, ...more);
  carryOver(fresh, s, pageIds);
  return fresh;
}

describe('links carried into a redesign', () => {
  it('go to the new site’s page at the same address, wherever the entry holds them', () => {
    const before = old();
    const kept = structuredClone(before);
    const s = redesigned(before);
    expect(s.site.homePageId).not.toBe(before.site.homePageId);
    const body = links(entry(s).body);
    expect(body[2]).toEqual(to(s.site.homePageId, { newTab: true }));
    // With its section, which the new page has too.
    expect(body[3]).toEqual(to(at(s, '/about/'), { anchor: 'main' }));
    expect(entry(s).values.order).toEqual(to(s.site.homePageId));
    expect(links(entry(s).values.steps)).toEqual([to(s.site.homePageId)]);
    expect(before).toEqual(kept);
  });

  it('with no page at that address keep where they went, named in Project health by their words', () => {
    const before = old();
    const catering = at(before, '/catering/');
    const s = redesigned(before);
    expect(s.manifest.formerPages).toEqual({ [catering]: { title: 'Catering and orders', route: '/catering/' } });
    const found = lost(s);
    // The text and the Aside of each of the two posts, and the field's default.
    expect(found).toHaveLength(5);
    expect(found.every((d) => d.formerPageId === catering)).toBe(true);
    expect(found.map((d) => d.message)).toContain(
      'Seasonal notes: “Cardamom buns”: a link in its text (“advance order”) went to “Catering and orders” at /catering/ before the redesign, and now goes nowhere. Choose a page for it.'
    );
    const inText = found.find((d) => d.owner?.id === 'en_buns' && d.site?.startsWith('body'))!;
    const inField = found.find((d) => d.owner?.id === 'en_buns' && d.site?.startsWith('values'))!;
    expect(destinationForDiagnostic(s, inText)).toEqual({ kind: 'entry', collectionId: 'notes', entryId: 'en_buns', field: 'body' });
    expect(destinationForDiagnostic(s, inField)).toMatchObject({ kind: 'entry', entryId: 'en_buns', value: 'aside' });
    // The website shows the words alone.
    const [p] = resolveRichText(entry(s).body, { state: s }) as unknown as Array<{ spans: Array<{ text: string; link?: unknown }> }>;
    expect(p.spans.filter((x) => x.link).map((x) => x.text)).toEqual(['home']);
    expect(p.spans.map((x) => x.text).join('')).toBe('Place an advance order or go home');
  });

  it('keeps nothing of the old pages when every link has its page', () => {
    const s = redesigned(old(), [{ type: 'page.create', title: 'Orders', route: '/catering/' }]);
    expect(s.manifest.formerPages).toBeUndefined();
    expect(lost(s)).toEqual([]);
    expect(links(entry(s).body)[0]).toEqual(to(at(s, '/catering/')));
    expect(links(entry(s).body)[2]).toEqual(to(s.site.homePageId, { newTab: true }));
  });

  it('to a section the page there has not got wait for a page too, since they would stop the export', () => {
    const before = old();
    const about = at(before, '/about/');
    const body: RichText = [
      { type: 'p', spans: [{ text: 'Our team', link: to(about, { anchor: 'team' }) }, { text: ' or ' }, { text: 'us', link: to(about) }] }
    ];
    const s = redesigned(run(before, { type: 'entry.update', collectionId: 'notes', entryId: 'en_buns', body } as EditOperation));
    expect(links(entry(s).body)).toEqual([to(about, { anchor: 'team' }), to(at(s, '/about/'))]);
    const found = lost(s).find((d) => d.formerPageId === about)!;
    expect(found.message).toContain(
      'a link in its text (“Our team”) went to a section of “About” at /about/ before the redesign, and now goes nowhere. Choose a page for it.'
    );
    // The page now there can be chosen, for its top.
    const fixed = run(s, ...repointFormerLinks(s, about, at(s, '/about/'), found));
    expect(links(entry(fixed).body)).toEqual([to(at(s, '/about/')), to(at(s, '/about/'))]);
  });

  it('reads a page’s sections once every link has moved, since an entry’s link can decide what a page shows', () => {
    const before = old();
    const home = before.site.homePageId;
    const body: RichText = [{ type: 'p', spans: [{ text: 'Our team', link: to(home, { anchor: 'team' }) }] }];
    const from = run(before, {
      type: 'entry.update',
      collectionId: 'notes',
      entryId: 'en_buns',
      body,
      values: { order: to(home, { anchor: 'main' }) }
    } as EditOperation);
    const fresh = site();
    // The section shows only while the post's own link goes to a page this site has.
    carryOver(
      fresh,
      from,
      (s) => new Set(Object.hasOwn(s.pages, (entry(s).values.order as LinkValue).target) ? ['main', 'team'] : ['main'])
    );
    expect(links(entry(fresh).body)).toEqual([to(fresh.site.homePageId, { anchor: 'team' })]);
  });

  it('names two links side by side to different sections as two', () => {
    const before = old();
    const catering = at(before, '/catering/');
    const body: RichText = [
      {
        type: 'p',
        spans: [
          { text: 'Menu', link: to(catering, { anchor: 'menu' }) },
          { text: 'Prices', link: to(catering, { anchor: 'prices' }) }
        ]
      }
    ];
    const s = redesigned(run(before, { type: 'entry.update', collectionId: 'notes', entryId: 'en_buns', body } as EditOperation));
    expect(lost(s).find((d) => d.owner?.id === 'en_buns' && d.site?.startsWith('body'))!.message).toContain('(“Menu”, “Prices”)');
  });

  it('matches an address whatever its capitals', () => {
    const s = site();
    expect(pageAtAddress({ pages: { pg_a: { ...s.pages[s.site.homePageId], id: 'pg_a', route: '/About/' } } }, '/about/')).toBe('pg_a');
  });

  it('finds the page again in a later redesign that has one at that address', () => {
    const back = redesigned(redesigned(old()), [{ type: 'page.create', title: 'Orders', route: '/catering/' }]);
    expect(links(entry(back).body)[0]).toEqual(to(at(back, '/catering/')));
    expect(back.manifest.formerPages).toBeUndefined();
    const still = redesigned(redesigned(old()));
    expect(Object.values(still.manifest.formerPages ?? {})).toEqual([{ title: 'Catering and orders', route: '/catering/' }]);
    expect(lost(still)).toHaveLength(5);
  });

  it('stay through other edits of the entry: the writer, a field’s Markdown and Live', () => {
    const before = old();
    const catering = at(before, '/catering/');
    const s = redesigned(before);
    const kept = to(catering);
    expect(articleLinks(s).link(`so-link:${JSON.stringify(kept)}`, false, [])).toEqual(kept);
    expect(linkShown(s)(kept)).toBe(false);
    const body: RichText = [...(entry(s).body as RichText), { type: 'p', spans: [{ text: 'More.' }] }];
    const aside = richTextToMarkdown(entry(s).values.aside as RichText, s.pages).replace('Cater', 'Catering');
    const edited = run(s, { type: 'entry.update', collectionId: 'notes', entryId: 'en_buns', body, values: { aside } } as EditOperation);
    expect(links(entry(edited).body)[0]).toEqual(kept);
    expect(entry(edited).values.aside).toEqual([{ type: 'p', spans: [{ text: 'Catering', link: kept }] }]);
    // Cut and pasted in the writer, its words are read by the address it shows, which is the old page's ID.
    expect(articleLinks(s).link(`${catering}#menu`, false, [])).toEqual(to(catering, { anchor: 'menu' }));
    expect(articleLinks(s).link('pg_never', false, [])).toBeNull();
    // Any other page that is not there is still refused.
    expect(() =>
      run(s, {
        type: 'entry.update',
        collectionId: 'notes',
        entryId: 'en_buns',
        body: [{ type: 'p', spans: [{ text: 'x', link: to('pg_never') }] }]
      } as EditOperation)
    ).toThrow(/does not exist/);
  });

  it('never stop a copy of the entry from being saved', () => {
    const s = redesigned(old());
    const copy = run(s, {
      type: 'entry.create',
      collectionId: 'notes',
      entryId: 'en_copy',
      title: 'Buns again',
      body: entry(s).body
    } as EditOperation);
    const brought = introducedDiagnostics(lost(s), lost(copy));
    expect(brought.length).toBeGreaterThan(0);
    expect(brought.filter(blocksSaving)).toEqual([]);
    // A link to a page that never was still does.
    expect(blocksSaving({ ...brought[0], formerPageId: undefined })).toBe(true);
  });

  it('reads a damaged record of the old pages as none', () => {
    const s = site();
    for (const formerPages of [null, 'x', { pg_a: null }, { pg_a: { title: 1, route: '/' } }, { pg_a: { title: 'A', route: 1 } }])
      expect(formerPage({ pages: s.pages, manifest: { ...s.manifest, formerPages: formerPages as never } }, 'pg_a')).toBeUndefined();
  });
});

describe('choosing a page for a link that lost its own', () => {
  it('changes the links in the one place a finding names, or every one that went there, and leaves the rest', () => {
    const before = old();
    const catering = at(before, '/catering/');
    const s = redesigned(before);
    const about = at(s, '/about/');
    const buns = lost(s).find((d) => d.owner?.id === 'en_buns' && d.site?.startsWith('body'))!;
    const shown = structuredClone(s);
    expect(formerLinkPlaces(s, catering, buns)).toEqual({ here: true, elsewhere: true });
    const one = repointFormerLinks(s, catering, about, buns);
    expect(one.map((o) => o.type)).toEqual(['entry.update']);
    expect(s).toEqual(shown);
    const fixed = run(s, ...one);
    expect(links(entry(fixed).body).map((l) => l.target)).toEqual([about, about, s.site.homePageId, about]);
    expect(entry(fixed).values).toEqual(entry(s).values);
    expect(entry(fixed, 'en_ryes')).toEqual(entry(s, 'en_ryes'));
    // The Aside of the same post is its own finding, and can go to another page.
    expect(lost(fixed)).toHaveLength(4);
    const aside = lost(fixed).find((d) => d.owner?.id === 'en_buns')!;
    const both = run(fixed, ...repointFormerLinks(fixed, catering, s.site.homePageId, aside));
    expect(links(entry(both).values.aside)).toEqual([to(s.site.homePageId)]);
    expect(entry(both).body).toEqual(entry(fixed).body);
    const all = run(s, ...repointFormerLinks(s, catering, about));
    expect(lost(all)).toEqual([]);
    expect(all.collections.notes.settings.fields?.order.default).toEqual(to(about));
    // A collection's defaults are its own finding.
    const byDefault = lost(s).find((d) => d.owner?.kind === 'collection')!;
    expect(repointFormerLinks(s, catering, about, byDefault).map((o) => o.type)).toEqual(['collection.update']);
    // Content mode protects it, and leaves the entries' links to change.
    const locked = { ...s, manifest: { ...s.manifest, editingMode: 'content' as const } };
    expect(formerLinkPlaces(locked, catering, byDefault)).toEqual({ here: false, elsewhere: true });
    expect(repointFormerLinks(locked, catering, about).map((o) => o.type)).toEqual(['entry.update', 'entry.update']);
  });

  it('names a list’s cell, and drops a section the chosen page has not got', () => {
    const before = old();
    const catering = at(before, '/catering/');
    const rows = [
      { id: 'r1', go: to(catering, { anchor: 'menu' }) },
      { id: 'r2', go: to(catering, { newTab: true }) }
    ];
    const s = redesigned(
      run(before, { type: 'entry.update', collectionId: 'notes', entryId: 'en_buns', values: { steps: rows } } as EditOperation)
    );
    const first = lost(s).find((d) => d.site?.startsWith('values|steps|r1|'))!;
    const fixed = run(s, ...repointFormerLinks(s, catering, s.site.homePageId, first));
    expect(links(entry(fixed).values.steps)).toEqual([to(s.site.homePageId), to(catering, { newTab: true })]);
  });

  it('leaves the entries of a collection synced from a source to the source', () => {
    const before = old();
    const catering = at(before, '/catering/');
    const s = redesigned(before);
    s.collections.notes.settings.sourceId = 'feed';
    const buns = lost(s).find((d) => d.owner?.id === 'en_buns')!;
    expect(formerLinkPlaces(s, catering, buns)).toEqual({ here: false, elsewhere: true });
    expect(repointFormerLinks(s, catering, at(s, '/about/')).map((o) => o.type)).toEqual(['collection.update']);
  });
});
