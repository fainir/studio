/**
 * A WordPress custom field whose values name the old site's posts and pages by their IDs (#6146), as a listing's agent
 * does: offered to be read as links to them, each going to the post or page it names on the new site, those naming
 * nothing the import brings named; and a sample of what the ticked fields bring, for the author to check first.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { knownPosts, planOperations, planPostImport, readerPages } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { customFieldsOf, type AcfField } from '../../src/main/posts-import/wordpress-fields';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-field-ids-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Haven</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const item = (id: number, type: string, title: string, slug: string, extra = '', status = 'publish') =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', `https://old.example/${type === 'page' ? '' : `${type}/`}${slug}/`)}${field('wp:status', status)}${field('wp:post_date', '2026-11-04 10:00:00')}<content:encoded><![CDATA[<p>${title} text.</p>]]></content:encoded>${extra}`;
const acfField = (id: number, key: string, label: string, name: string, type: string) =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', 'acf-field')}${field('title', label)}${field('wp:post_name', key)}${field('wp:status', 'publish')}${field('wp:post_parent', '900')}<excerpt:encoded><![CDATA[${name}]]></excerpt:encoded><content:encoded><![CDATA[a:2:{s:4:"type";s:${type.length}:"${type}";s:8:"required";i:0;}]]></content:encoded>`;
const property = (id: number, title: string, slug: string, agent: string, extra = '') =>
  item(id, 'property', title, slug, `${meta('agent', agent)}${meta('price', String(id * 1000 + 250))}${extra}`);

const AGENTS = [item(57, 'agent', 'Jane Smith', 'jane-smith'), item(58, 'agent', 'Omar Haddad', 'omar-haddad')];
const SITE = [
  ...AGENTS,
  item(12, 'page', 'Lettings', 'lettings'),
  property(1, 'Harbour flat', 'harbour-flat', '57'),
  property(2, 'Garden house', 'garden-house', '58', meta('bedrooms', '3')),
  property(3, 'Mill cottage', 'mill-cottage', '57'),
  // An agent who left, whose profile is in the bin: no post the import brings has the ID.
  property(4, 'Old barn', 'old-barn', '99')
];

const read = (s: ProjectState, items = SITE, types = ['property', 'agent'], withPages = true) =>
  readWordPress(wxr(items), readerPages(s, true), undefined, knownPosts(s), withPages, types);

describe('a custom field naming posts by their IDs (#6146)', () => {
  it('is offered as links to the posts it names, and kept as numbers until the author chooses', async () => {
    const state = createStarterState('business', 'Studio', false);
    const plan = planPostImport(state, await read(state), '2026-12-14', { customFields: ['agent', 'price'] });
    expect(plan.problems).toEqual([]);
    const agent = plan.customFields!.offers.find((o) => o.key === 'agent')!;
    expect(agent).toMatchObject({
      type: 'number',
      chosen: true,
      ids: { chosen: false, found: 3, unfound: 1, types: [], examples: ['99'] }
    });
    // A price naming no post is never offered so.
    expect(plan.customFields!.offers.find((o) => o.key === 'price')!.ids).toBeUndefined();
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const harbour = Object.values(after.collections.posts.entries).find((e) => e.title === 'Harbour flat')!;
    expect(harbour.values).toMatchObject({ agent: 57, price: 1250 });
  });

  it('goes to the post each value names once chosen, naming those it can’t, whatever order they come in', async () => {
    const state = createStarterState('business', 'Studio', false);
    const plan = planPostImport(state, await read(state), '2026-12-14', { customFields: ['agent', 'price'], linkFields: ['agent'] });
    expect(plan.problems).toEqual([]);
    const agent = plan.customFields!.offers.find((o) => o.key === 'agent')!;
    expect(agent).toMatchObject({ type: 'link', ids: { chosen: true, found: 3, unfound: 1 } });
    const barn = plan.posts.find((p) => p.title === 'Old barn')!;
    expect(barn.notes).toContain('Its Agent (“99”) was left out: no post or page this import brings has that ID.');
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const posts = after.collections.posts;
    expect(posts.settings.fields?.agent).toMatchObject({
      type: 'link',
      description: 'From the WordPress custom field “agent”, linking to the posts it names.'
    });
    const byTitle = (t: string) => Object.values(posts.entries).find((e) => e.title === t)!;
    // The agents come after the listings in this import, and are linked all the same.
    expect(byTitle('Harbour flat').values.agent).toEqual({ type: 'entry', target: byTitle('Jane Smith').id });
    expect(byTitle('Garden house').values.agent).toEqual({ type: 'entry', target: byTitle('Omar Haddad').id });
    expect(byTitle('Old barn').values.agent).toBeUndefined();
  });

  it('names the type of the posts its values name when the import doesn’t bring them', async () => {
    const state = createStarterState('business', 'Studio', false);
    const plan = planPostImport(state, await read(state, SITE, ['property']), '2026-12-14', {
      customFields: ['agent'],
      linkFields: ['agent']
    });
    expect(plan.problems).toEqual([]);
    expect(plan.customFields!.offers[0].ids).toEqual({
      chosen: true,
      found: 0,
      unfound: 4,
      types: ['agent'],
      examples: ['57', '58', '99']
    });
    expect(plan.posts.find((p) => p.title === 'Harbour flat')!.notes).toContain(
      'Its Agent (“57”) was left out: it names an item of the type “agent” this import doesn’t bring.'
    );
    // No post brings a value for it, so the collection gets no field of it.
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    expect(after.collections.posts.settings.fields?.agent).toBeUndefined();
  });

  it('goes to a page the import brings, and tells a published post its page arrives as a draft', async () => {
    const state = createStarterState('business', 'Studio', false);
    const items = [
      item(12, 'page', 'Lettings', 'lettings', '', 'draft'),
      item(13, 'page', 'Sales', 'sales'),
      property(1, 'Harbour flat', 'harbour-flat', '12'),
      property(2, 'Garden house', 'garden-house', '13')
    ];
    const plan = planPostImport(state, await read(state, items, ['property']), '2026-12-14', {
      customFields: ['agent'],
      linkFields: ['agent']
    });
    expect(plan.problems).toEqual([]);
    expect(plan.posts[0].notes).toContain(
      'It links to the page “Lettings”, which arrives as a draft: publish that page, or change the link, before the website is exported.'
    );
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const page = (t: string) => Object.values(after.pages).find((p) => p.title === t)!.id;
    const entry = (t: string) => Object.values(after.collections.posts.entries).find((e) => e.title === t)!;
    expect(entry('Harbour flat').values.agent).toEqual({ type: 'page', target: page('Lettings') });
    expect(entry('Garden house').values.agent).toEqual({ type: 'page', target: page('Sales') });
  });

  it('is never offered for a field whose kind is not a number, nor one whose numbers name posts by chance', async () => {
    const state = createStarterState('business', 'Studio', false);
    const facts = (lot: string, rooms: string, own = '1') =>
      `${meta('let', own)}${meta('_let', 'field_let')}${meta('rooms', rooms)}${meta('lot', lot)}`;
    const items = [
      ...AGENTS,
      item(12, 'page', 'Lettings', 'lettings'),
      // ACF's yes or no keeps 1, which post 1 is: still yes or no.
      item(1, 'property', 'Harbour flat', 'harbour-flat', facts('57', '57')),
      item(2, 'property', 'Garden house', 'garden-house', facts('58', '4')),
      item(3, 'property', 'Mill cottage', 'mill-cottage', facts('12', '5', '0')),
      acfField(901, 'field_let', 'Let', 'let', 'true_false')
    ];
    const plan = planPostImport(state, await read(state, items), '2026-12-14', {
      customFields: ['let', 'rooms', 'lot'],
      linkFields: ['let', 'rooms', 'lot']
    });
    expect(plan.customFields!.offers.find((o) => o.key === 'let')).toMatchObject({ type: 'boolean' });
    expect(plan.customFields!.offers.find((o) => o.key === 'let')!.ids).toBeUndefined();
    // One room count of three happens to be an agent's ID: not enough to read them as links.
    expect(plan.customFields!.offers.find((o) => o.key === 'rooms')).toMatchObject({ type: 'number' });
    expect(plan.customFields!.offers.find((o) => o.key === 'rooms')!.ids).toBeUndefined();
    // Lot numbers that happen to be two agents' IDs and a page's: posts of more than one type are no field's.
    expect(plan.customFields!.offers.find((o) => o.key === 'lot')).toMatchObject({ type: 'number' });
    expect(plan.customFields!.offers.find((o) => o.key === 'lot')!.ids).toBeUndefined();
  });

  it('reads an ACF field naming posts, one or a list of them, and a list goes in as a list of links', async () => {
    const state = createStarterState('business', 'Studio', false);
    const items = [
      ...AGENTS,
      item(
        1,
        'property',
        'Harbour flat',
        'harbour-flat',
        `${meta('agent', '57')}${meta('_agent', 'field_agent')}${meta('team', 'a:2:{i:0;s:2:"58";i:1;s:2:"57";}')}${meta('_team', 'field_team')}`
      ),
      item(
        2,
        'property',
        'Garden house',
        'garden-house',
        `${meta('agent', '58')}${meta('_agent', 'field_agent')}${meta('team', 'a:1:{i:0;i:58;}')}${meta('_team', 'field_team')}`
      ),
      acfField(901, 'field_agent', 'Listing agent', 'agent', 'post_object'),
      acfField(902, 'field_team', 'Team', 'team', 'relationship')
    ];
    const plan = planPostImport(state, await read(state, items), '2026-12-14', {
      customFields: ['agent', 'team'],
      linkFields: ['agent', 'team']
    });
    expect(plan.problems).toEqual([]);
    expect(plan.customFields!.offers.find((o) => o.key === 'agent')).toMatchObject({
      label: 'Listing agent',
      type: 'link',
      ids: { found: 2 }
    });
    expect(plan.customFields!.offers.find((o) => o.key === 'team')).toMatchObject({
      type: 'link',
      list: true,
      ids: { found: 3, unfound: 0 }
    });
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const posts = after.collections.posts;
    const byTitle = (t: string) => Object.values(posts.entries).find((e) => e.title === t)!;
    const [jane, omar] = [byTitle('Jane Smith').id, byTitle('Omar Haddad').id];
    expect(byTitle('Harbour flat').values.agent).toEqual({ type: 'entry', target: jane });
    expect(byTitle('Harbour flat').values.team).toEqual([
      { id: 'r1', value: { type: 'entry', target: omar } },
      { id: 'r2', value: { type: 'entry', target: jane } }
    ]);
    // A list of one ID is a list still.
    expect(byTitle('Garden house').values.team).toEqual([{ id: 'r1', value: { type: 'entry', target: omar } }]);
  });

  it('reads a list of IDs only when each one is a whole ID a number keeps exactly', () => {
    const acf = new Map<string, AcfField>([['field_team', { type: 'relationship', label: 'Team', nested: false }]]);
    const read = (team: string) =>
      customFieldsOf(
        new Map([
          ['team', team],
          ['_team', 'field_team']
        ]),
        acf
      );
    expect(read('a:2:{i:0;s:2:"58";i:1;i:57;}')?.team).toMatchObject({ value: '58', more: [{ value: '57' }] });
    expect(read('a:1:{i:0;i:9007199254740993;}')).toBeUndefined();
    // A list of one is a list still.
    expect(read('a:1:{i:0;s:2:"58";}')?.team).toMatchObject({ value: '58', more: [] });
    expect(read('a:1:{i:0;s:4:"Jane";}')).toBeUndefined();
    expect(read('a:0:{}')).toBeUndefined();
  });

  it('goes on linking to the posts it names when imported again, chosen or not, even when one names nothing now', async () => {
    let state: ProjectState = createStarterState('business', 'Studio', false);
    const first = planPostImport(state, await read(state), '2026-12-14', { customFields: ['agent'], linkFields: ['agent'] });
    state = applyOperations(state, planOperations(first, new Map())).state;
    // Two listings change agent to ones who have since left: one agent named, too few to offer the field afresh.
    const moved = (i: string) =>
      i.includes('harbour-flat')
        ? property(1, 'Harbour flat', 'harbour-flat', '98')
        : i.includes('mill-cottage')
          ? property(3, 'Mill cottage', 'mill-cottage', '97')
          : i;
    const again = planPostImport(state, await read(state, SITE.map(moved)), '2026-12-14', { customFields: ['agent'] });
    expect(again.problems).toEqual([]);
    const agent = again.customFields!.offers.find((o) => o.key === 'agent')!;
    expect(agent).toMatchObject({ type: 'link', existing: true, ids: { chosen: true, fixed: true, found: 1, unfound: 3 } });
    expect(agent.conflict).toBeUndefined();
    const garden = again.posts.find((p) => p.title === 'Garden house')!;
    const omar = Object.values(state.collections.posts.entries).find((e) => e.title === 'Omar Haddad')!;
    expect(garden.values?.agent).toEqual({ type: 'entry', target: omar.id });
    // Every post is here already, which the sample leaves out: it may be skipped.
    expect(again.customFields!.sample ?? []).toEqual([]);
  });

  it('reads no other site’s numbers into links made before, when they name none of its posts', async () => {
    let state: ProjectState = createStarterState('business', 'Studio', false);
    const first = planPostImport(state, await read(state), '2026-12-14', { customFields: ['agent'], linkFields: ['agent'] });
    state = applyOperations(state, planOperations(first, new Map())).state;
    const codes = [property(5, 'Quay loft', 'quay-loft', '800'), property(6, 'Orchard barn', 'orchard-barn', '801')];
    const again = planPostImport(state, await read(state, codes), '2026-12-14', { customFields: ['agent'], linkFields: ['agent'] });
    expect(again.customFields!.offers.find((o) => o.key === 'agent')!.ids).toBeUndefined();
    expect(again.posts.find((p) => p.title === 'Quay loft')!.values?.agent).toBeUndefined();
  });

  it('links the posts a field names into a link field the project has, made of addresses before', async () => {
    let state: ProjectState = createStarterState('business', 'Studio', false);
    const byAddress = SITE.map((i) =>
      i.includes('garden-house') ? property(2, 'Garden house', 'garden-house', 'https://old.example/agent/omar-haddad/') : i
    ).filter((i) => !i.includes('old-barn') && !i.includes('harbour-flat') && !i.includes('mill-cottage'));
    const first = planPostImport(state, await read(state, byAddress), '2026-12-14', { customFields: ['agent'] });
    expect(first.customFields!.offers.find((o) => o.key === 'agent')).toMatchObject({ type: 'link' });
    state = applyOperations(state, planOperations(first, new Map())).state;
    const again = planPostImport(state, await read(state), '2026-12-14', { customFields: ['agent'] });
    const agent = again.customFields!.offers.find((o) => o.key === 'agent')!;
    expect(agent).toMatchObject({ type: 'link', existing: true, ids: { chosen: true, fixed: true } });
    const jane = Object.values(state.collections.posts.entries).find((e) => e.title === 'Jane Smith')!;
    expect(again.posts.find((p) => p.title === 'Harbour flat')!.values?.agent).toEqual({ type: 'entry', target: jane.id });
  });

  it('is offered with a 0 among its values, which names no post', async () => {
    const state = createStarterState('business', 'Studio', false);
    const items = SITE.map((i) => (i.includes('old-barn') ? property(4, 'Old barn', 'old-barn', '0') : i));
    const plan = planPostImport(state, await read(state, items), '2026-12-14', { customFields: ['agent'], linkFields: ['agent'] });
    expect(plan.customFields!.offers.find((o) => o.key === 'agent')).toMatchObject({ type: 'link', ids: { chosen: true, found: 3 } });
    expect(plan.posts.find((p) => p.title === 'Harbour flat')!.values?.agent).toMatchObject({ type: 'entry' });
    expect(plan.posts.find((p) => p.title === 'Old barn')!.values?.agent).toBeUndefined();
  });

  it('is not offered when fewer than half its values name posts, though two of them do', async () => {
    const state = createStarterState('business', 'Studio', false);
    const codes = ['57', '58', '900', '901', '902'];
    const items = [...AGENTS, ...codes.map((c, i) => property(i + 1, `Lot ${c}`, `lot-${c}`, c))];
    const plan = planPostImport(state, await read(state, items), '2026-12-14', { customFields: ['agent'], linkFields: ['agent'] });
    expect(plan.customFields!.offers.find((o) => o.key === 'agent')).toMatchObject({ type: 'number' });
    expect(plan.customFields!.offers.find((o) => o.key === 'agent')!.ids).toBeUndefined();
  });

  it('never reads values into a field an earlier import made of numbers as links', async () => {
    let state: ProjectState = createStarterState('business', 'Studio', false);
    const first = planPostImport(state, await read(state), '2026-12-14', { customFields: ['agent'] });
    state = applyOperations(state, planOperations(first, new Map())).state;
    expect(state.collections.posts.settings.fields?.agent).toMatchObject({ type: 'number' });
    const again = planPostImport(state, await read(state), '2026-12-14', { customFields: ['agent'], linkFields: ['agent'] });
    const agent = again.customFields!.offers.find((o) => o.key === 'agent')!;
    expect(agent).toMatchObject({ type: 'number', existing: true });
    expect(agent.ids).toBeUndefined();
    expect(again.posts.find((p) => p.title === 'Harbour flat')!.values?.agent).toBe(57);
  });
});

describe('a sample of what the ticked custom fields bring (#6146)', () => {
  it('shows the posts with values for the most of them, in the export’s order, each link by the title it goes to', async () => {
    const state = createStarterState('business', 'Studio', false);
    const plan = planPostImport(state, await read(state), '2026-12-14', {
      customFields: ['agent', 'bedrooms'],
      linkFields: ['agent']
    });
    const preview = postImportPreview('review', plan);
    expect(preview.customFields?.find((f) => f.key === 'agent')?.ids).toEqual({
      chosen: true,
      found: 3,
      unfound: 1,
      types: [],
      examples: ['99']
    });
    // Garden house has both fields, so it is shown; of the rest, those first in the export.
    expect(preview.customFieldSample).toEqual([
      { title: 'Harbour flat', fields: [{ key: 'agent', values: [{ text: '', to: 'Jane Smith' }] }] },
      {
        title: 'Garden house',
        fields: [
          { key: 'agent', values: [{ text: '', to: 'Omar Haddad' }] },
          { key: 'bedrooms', values: [{ text: '3' }] }
        ]
      },
      { title: 'Mill cottage', fields: [{ key: 'agent', values: [{ text: '', to: 'Jane Smith' }] }] }
    ]);
  });

  it('says why a value was left out beside the values that came in', async () => {
    const state = createStarterState('business', 'Studio', false);
    const items = [
      ...AGENTS,
      property(1, 'Harbour flat', 'harbour-flat', '57'),
      property(2, 'Garden house', 'garden-house', '58'),
      property(4, 'Old barn', 'old-barn', '99')
    ];
    const plan = planPostImport(state, await read(state, items), '2026-12-14', { customFields: ['agent'], linkFields: ['agent'] });
    expect(postImportPreview('review', plan).customFieldSample).toEqual([
      { title: 'Harbour flat', fields: [{ key: 'agent', values: [{ text: '', to: 'Jane Smith' }] }] },
      { title: 'Garden house', fields: [{ key: 'agent', values: [{ text: '', to: 'Omar Haddad' }] }] },
      {
        title: 'Old barn',
        fields: [{ key: 'agent', values: [], notes: ['Its Agent (“99”) was left out: no post or page this import brings has that ID.'] }]
      }
    ]);
  });

  it('is none while no field is ticked', async () => {
    const state = createStarterState('business', 'Studio', false);
    const plan = planPostImport(state, await read(state), '2026-12-14');
    expect(postImportPreview('review', plan).customFieldSample).toBeUndefined();
  });
});
