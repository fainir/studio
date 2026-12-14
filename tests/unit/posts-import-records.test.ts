/**
 * A WordPress site's custom post types as records (#6142): properties and agents each go into a collection of records of
 * their own, made by the import and named for the type, at the addresses they had, with fields of their own, while the
 * site's articles stay in its blog. The fields an import adds to records stay off their pages and cards until chosen.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { isDefaultLayout } from '@engine/collection-layouts';
import { applyOperations } from '@pipeline/apply';
import { entryRoute } from '@shared/collections';
import type { EditOperation } from '@shared/ops';
import type { NodeTree, ProjectState } from '@shared/types';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { knownPosts, newCollectionFor, planOperations, planPostImport, readerPages } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-records-'));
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
const at = (type: string, slug: string) => `https://old.example/${type === 'page' ? '' : type === 'post' ? 'guides/' : `${type}/`}${slug}/`;
const item = (id: number, type: string, title: string, slug: string, extra = '', body = `<p>${title} text.</p>`) =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', at(type, slug))}${field('wp:status', 'publish')}${field('wp:post_date', '2026-11-04 10:00:00')}<content:encoded><![CDATA[${body}]]></content:encoded>${extra}`;
const property = (id: number, title: string, slug: string, agent: string) =>
  item(
    id,
    'property',
    title,
    slug,
    meta('price', String(id * 100000 + 50000)) +
      meta('bedrooms', String(id + 1)) +
      meta('reference', `HV-${id}`) +
      meta('agent', agent) +
      meta('vendor_notes', 'Wants a quick sale')
  );
const agent = (id: number, title: string, slug: string) =>
  item(id, 'agent', title, slug, meta('phone', `021 555 01${id}`) + meta('email', `${slug}@haven.example`));

const SITE = [
  item(5, 'page', 'About', 'about'),
  agent(57, 'Jane Smith', 'jane-smith'),
  agent(58, 'Omar Haddad', 'omar-haddad'),
  property(1, 'Lantern House', 'lantern-house', '57'),
  property(2, 'Garden Flat', 'garden-flat', '58'),
  item(30, 'post', 'Moving to the coast', 'moving', '', `<p>See <a href="${at('property', 'lantern-house')}">Lantern House</a>.</p>`)
];

const read = (s: ProjectState, types: string[], withPages = false) =>
  readWordPress(wxr(SITE), readerPages(s, true), undefined, knownPosts(s), withPages, types);
const starter = () => createStarterState('business', 'Studio', false);
const ofType = (ops: EditOperation[], type: string) => ops.find((op) => op.type === type) as Record<string, unknown> | undefined;
/** The custom fields a layout shows, by name. */
const layoutFields = (tree: NodeTree) =>
  [...new Set(JSON.stringify(tree).match(/"\$entry":"field\.([A-Za-z0-9]+)/g) ?? [])].map((m) => m.slice('"$entry":"field.'.length)).sort();

describe('a collection of records made for a custom post type (#6142)', () => {
  it('is named for the type, at the folder its posts had, with an ID no collection has', () => {
    const state = starter();
    const posts = [{ oldPath: '/property/lantern-house/' }, { oldPath: '/property/garden-flat/' }];
    expect(newCollectionFor(state, 'property', posts)).toEqual({
      id: 'properties',
      name: 'Properties',
      singularName: 'Property',
      route: '/property/'
    });
    // A key that reads as a plural already is its name; one in two folders, or none, is at its ID's own.
    expect(newCollectionFor(state, 'hv_agents', [{ oldPath: '/team/jane/' }, { oldPath: '/staff/omar/' }])).toEqual({
      id: 'hv-agents',
      name: 'Hv agents',
      route: '/hv-agents/'
    });
    const taken = applyOperations(state, [
      { type: 'collection.create', collectionId: 'properties', name: 'Listings', route: '/property/' } as EditOperation
    ]).state;
    // The ID taken goes on to the next, and so does an address something here holds.
    expect(newCollectionFor(taken, 'property', posts)).toMatchObject({ id: 'properties-2', route: '/properties-2/' });
    // An address with a capital or a fourth level is never a collection's.
    expect(newCollectionFor(state, 'property', [{ oldPath: '/Property/x/' }]).route).toBe('/properties/');
    expect(newCollectionFor(state, 'property', [{ oldPath: '/a/b/c/d/x/' }]).route).toBe('/properties/');
    // Nor is one the website keeps for itself, or a page has: the next ID's is.
    expect(newCollectionFor(state, 'asset', [{ oldPath: '/a/x/' }, { oldPath: '/b/y/' }])).toMatchObject({
      id: 'assets-2',
      route: '/assets-2/'
    });
    // Nor another collection's archive folder.
    const blog = applyOperations(state, [{ type: 'collection.create', collectionId: 'posts', route: '/blog/' } as EditOperation]).state;
    expect(newCollectionFor(blog, 'property', [{ oldPath: '/blog/category/x/' }]).route).toBe('/properties/');
    const paged = applyOperations(state, [{ type: 'page.create', title: 'Properties', route: '/properties/' } as EditOperation]).state;
    expect(newCollectionFor(paged, 'property', [{ oldPath: '/Property/x/' }])).toMatchObject({
      id: 'properties-2',
      route: '/properties-2/'
    });
  });

  it('takes the posts of that type alone, at their very addresses, without the site’s pages or menus', async () => {
    const state = starter();
    const plan = planPostImport(state, await read(state, ['property'], true), '2026-12-14', { into: 'property' });
    expect(plan.problems).toEqual([]);
    expect(plan.collection).toEqual({
      id: 'properties',
      name: 'Properties',
      route: '/property/',
      create: true,
      records: { follows: true },
      forType: { type: 'property', from: 'Posts', singularName: 'Property' }
    });
    expect(plan.pages).toEqual([]);
    expect(plan.menus).toBeUndefined();
    // A collection of records is in no feed: the blog's import keeps the old feed's address.
    expect(plan.feedRedirect).toBeUndefined();
    expect(postImportPreview('r', plan).collection).toEqual({
      id: 'properties',
      name: 'Properties',
      route: '/property/',
      create: true,
      records: {},
      forType: { type: 'property', from: 'Posts' }
    });
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const c = after.collections.properties;
    expect(c.settings).toMatchObject({ name: 'Properties', kind: 'structured', singularName: 'Property', route: '/property/' });
    // Each keeps the address it had, which needs nothing sent on.
    const lantern = Object.values(c.entries).find((e) => e.title === 'Lantern House')!;
    expect(entryRoute(c, lantern)).toBe('/property/lantern-house/');
    expect(plan.posts.every((p) => !p.redirectFrom && !p.lostAddress)).toBe(true);
    expect(Object.keys(after.collections)).not.toContain('posts');
    expect(Object.keys(after.pages)).toEqual(Object.keys(state.pages));
  });

  it('shows on its pages and cards only the fields chosen to show, keeping the rest for the editor', async () => {
    const state = starter();
    const fields = ['price', 'bedrooms', 'reference', 'vendor_notes'];
    const plan = planPostImport(state, await read(state, ['property']), '2026-12-14', { into: 'property', customFields: fields });
    expect(plan.problems).toEqual([]);
    const ops = planOperations(plan, new Map(), [], { shownFields: ['price', 'reference'] });
    expect(ofType(ops, 'collection.create')).toMatchObject({
      kind: 'structured',
      layoutFields: ['price', 'reference'],
      cardFields: ['price', 'reference']
    });
    const after = applyOperations(state, ops).state;
    const c = after.collections.properties;
    // Every ticked field is the collection's, and each entry holds its values.
    expect(Object.keys(c.settings.fields)).toEqual(['price', 'bedrooms', 'reference', 'vendorNotes']);
    expect(Object.values(c.entries).find((e) => e.title === 'Lantern House')!.values).toEqual({
      price: 150000,
      bedrooms: 2,
      reference: 'HV-1',
      vendorNotes: 'Wants a quick sale'
    });
    // Its layout is a record's, showing what was chosen and no byline or reading time.
    expect(layoutFields(c.settings.template)).toEqual(['price', 'reference']);
    expect(JSON.stringify(c.settings.template)).not.toMatch(/readingTime/);
    expect(c.settings.cardFields).toEqual(['price', 'reference']);

    // None chosen: none shows.
    const none = applyOperations(state, planOperations(plan, new Map())).state.collections.properties;
    expect(layoutFields(none.settings.template)).toEqual([]);
    expect(none.settings.cardFields).toEqual([]);

    // Every one chosen: the layout is the one it starts with, which keeps up with its fields.
    const all = planOperations(plan, new Map(), [], { shownFields: fields });
    expect(ofType(all, 'collection.create')).not.toHaveProperty('layoutFields');
    expect(ofType(all, 'collection.create')).not.toHaveProperty('cardFields');
    const shown = applyOperations(state, all).state.collections.properties;
    expect(layoutFields(shown.settings.template)).toEqual(['bedrooms', 'price', 'reference', 'vendorNotes']);
    expect(isDefaultLayout(after, shown.settings)).toBe(true);
  });

  it('keeps the links between records in their own collections, and from the blog’s articles to them', async () => {
    let state = starter();
    const agents = planPostImport(state, await read(state, ['agent']), '2026-12-14', { into: 'agent', customFields: ['phone', 'email'] });
    expect(agents.problems).toEqual([]);
    state = applyOperations(state, planOperations(agents, new Map(), [], { shownFields: ['phone', 'email'] })).state;
    const properties = planPostImport(state, await read(state, ['property']), '2026-12-14', {
      into: 'property',
      customFields: ['price', 'agent'],
      linkFields: ['agent']
    });
    expect(properties.problems).toEqual([]);
    expect(properties.customFields!.offers.find((o) => o.key === 'agent')!.ids).toMatchObject({ found: 2, unfound: 0 });
    state = applyOperations(state, planOperations(properties, new Map(), [], { shownFields: ['price', 'agent'] })).state;
    const jane = Object.values(state.collections.agents.entries).find((e) => e.title === 'Jane Smith')!;
    const lantern = Object.values(state.collections.properties.entries).find((e) => e.title === 'Lantern House')!;
    // Each collection has fields of its own: a property has no phone, an agent no price.
    expect(Object.keys(state.collections.agents.settings.fields)).toEqual(['phone', 'email']);
    expect(Object.keys(state.collections.properties.settings.fields)).toEqual(['price', 'agent']);
    expect(lantern.values.agent).toEqual({ type: 'entry', target: jane.id });

    // The guides come into the blog last, their links to a property going to its record.
    const blog = planPostImport(state, await read(state, ['post'], true), '2026-12-14');
    expect(blog.problems).toEqual([]);
    state = applyOperations(state, planOperations(blog, new Map())).state;
    const guide = Object.values(state.collections.posts.entries).find((e) => e.title === 'Moving to the coast')!;
    expect(JSON.stringify(guide.body)).toContain(`"target":"${lantern.id}"`);
    expect(Object.keys(state.collections.posts.settings.fields ?? {})).toEqual([]);

    // A record moved since is known at its old address no more: whatever has that address now keeps it.
    const moved = structuredClone(state);
    moved.collections.agents.entries[jane.id].slug = 'jane';
    expect(knownPosts(state).paths['/agent/jane-smith/']).toMatchObject({ entryId: jane.id });
    expect(knownPosts(moved).paths['/agent/jane-smith/']).toBeUndefined();
  });

  it('leaves the old site’s category archives to the blog’s import', async () => {
    const filed = SITE.map((i) =>
      i.replace('</wp:post_name>', '</wp:post_name><category domain="category" nicename="coastal"><![CDATA[Coastal]]></category>')
    );
    const state = starter();
    const from = (into?: string) =>
      readWordPress(wxr(filed), readerPages(state, true), undefined, knownPosts(state), false, ['property']).then((source) =>
        planPostImport(state, source, '2026-12-14', into ? { into } : {}).archiveRedirects.map((r) => r.from)
      );
    expect(await from()).toContain('/category/coastal/');
    expect(await from('property')).toEqual([]);
  });
});

describe('a WordPress import into a collection of records the project has (#6142)', () => {
  const withAgents = (change: Record<string, unknown> = {}) =>
    applyOperations(starter(), [
      {
        type: 'collection.create',
        collectionId: 'agents',
        name: 'Agents',
        kind: 'structured',
        route: '/agent/',
        fields: { phone: { type: 'string', label: 'Phone', default: '' } },
        ...change
      } as EditOperation
    ]).state;

  it('brings the posts as its records, and the fields it adds stay off its pages and cards until chosen', async () => {
    const state = withAgents();
    const plan = planPostImport(state, await read(state, ['agent']), '2026-12-14', {
      collectionId: 'agents',
      customFields: ['phone', 'email']
    });
    expect(plan.problems).toEqual([]);
    expect(plan.collection).toEqual({ id: 'agents', name: 'Agents', route: '/agent/', create: false, records: { follows: true } });
    expect(plan.feedRedirect).toBeUndefined();
    const ops = planOperations(plan, new Map());
    // Phone is its own field already, which its layout shows; Email is added for the editor alone.
    expect(ofType(ops, 'collection.update')).toMatchObject({ layoutFields: ['phone'], cardFields: ['phone'] });
    const after = applyOperations(state, ops).state.collections.agents;
    expect(Object.keys(after.settings.fields)).toEqual(['phone', 'email']);
    expect(layoutFields(after.settings.template)).toEqual(['phone']);
    expect(Object.values(after.entries).find((e) => e.title === 'Jane Smith')!.values).toEqual({
      phone: '021 555 0157',
      email: 'jane-smith@haven.example'
    });
    const shown = applyOperations(state, planOperations(plan, new Map(), [], { shownFields: ['email'] })).state.collections.agents;
    expect(layoutFields(shown.settings.template)).toEqual(['email', 'phone']);
    // Cards whose facts it chose take a field shown while they have room.
    const carded = withAgents({ cardFields: ['phone'] });
    const again = planPostImport(carded, await read(carded, ['agent']), '2026-12-14', {
      collectionId: 'agents',
      customFields: ['phone', 'email']
    });
    expect(ofType(planOperations(again, new Map(), [], { shownFields: ['email'] }), 'collection.update')).toMatchObject({
      cardFields: ['phone', 'email']
    });
    expect(ofType(planOperations(again, new Map()), 'collection.update')).not.toHaveProperty('cardFields');
  });

  it('leaves a layout the author edited as it is, and its cards to the facts it had', async () => {
    let state = withAgents({ cardFields: ['phone'] });
    // An edited layout: a record's with its fields taken out.
    state = applyOperations(state, [{ type: 'collection.update', collectionId: 'agents', layoutFields: [] } as EditOperation]).state;
    const plan = planPostImport(state, await read(state, ['agent']), '2026-12-14', { collectionId: 'agents', customFields: ['email'] });
    expect(plan.collection.records).toEqual({ follows: false, cardFields: ['phone'] });
    expect(postImportPreview('r', plan).collection.records).toEqual({ edited: true });
    const ops = planOperations(plan, new Map());
    expect(ofType(ops, 'collection.update')).not.toHaveProperty('layoutFields');
    expect(ofType(ops, 'collection.update')).not.toHaveProperty('cardFields');
    const after = applyOperations(state, ops).state.collections.agents;
    expect(layoutFields(after.settings.template)).toEqual([]);
    expect(after.settings.cardFields).toEqual(['phone']);
  });

  it('takes no Markdown folder, nor a WordPress site into records without text of their own', async () => {
    const state = withAgents({ hasBody: false });
    const plan = planPostImport(state, await read(state, ['agent']), '2026-12-14', { collectionId: 'agents' });
    expect(plan.problems).toEqual([expect.stringMatching(/have no text of their own/)]);
    const markdown = planPostImport(withAgents(), { ...(await read(state, ['agent'])), kind: 'markdown' }, '2026-12-14', {
      collectionId: 'agents'
    });
    expect(markdown.problems).toEqual([expect.stringMatching(/holds records rather than articles/)]);
  });
});

describe('the fields a records layout shows (#6142)', () => {
  it('are fields of a collection of records whose layout nobody has edited', () => {
    const state = starter();
    const create = (op: Record<string, unknown>) =>
      applyOperations(state, [{ type: 'collection.create', collectionId: 'listings', route: '/listings/', ...op } as EditOperation]);
    const fields = { price: { type: 'number', label: 'Price', default: 0 }, notes: { type: 'string', label: 'Notes', default: '' } };
    const made = create({ kind: 'structured', fields, layoutFields: ['price'] }).state;
    expect(layoutFields(made.collections.listings.settings.template)).toEqual(['price']);
    expect(() => create({ fields, layoutFields: ['price'] })).toThrow(/only a collection of records chooses the fields its layout shows/);
    expect(() => create({ kind: 'structured', fields, layoutFields: ['area'] })).toThrow(/has no field "area"/);
    // Made so, it is an edited layout: another change of fields leaves it, and choosing again is refused.
    const added = applyOperations(made, [
      {
        type: 'collection.update',
        collectionId: 'listings',
        fields: { ...fields, area: { type: 'number', label: 'Area', default: 0 } }
      } as EditOperation
    ]).state;
    expect(layoutFields(added.collections.listings.settings.template)).toEqual(['price']);
    expect(() =>
      applyOperations(added, [{ type: 'collection.update', collectionId: 'listings', layoutFields: ['price', 'area'] } as EditOperation])
    ).toThrow(/its layout has been edited/);
  });
});
