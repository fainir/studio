/**
 * A mapped path whose parent a source's type change turned into text, a number or a list (#5657): Notion lets a date
 * column become text, and `properties.Date.start` then steps into a string. That is said, as a date that is there but
 * cannot be read is, never synced as a record with nothing there. A path the kind of source reads by itself (Sanity's
 * `slug.current`) still reads as nothing, as a source may keep that detail another way.
 */
import { describe, expect, it } from 'vitest';
import { blockedStep, readPath } from '@shared/source-paths';
import type { SourceMapping } from '@shared/types';
import { mapRecord, MappingError } from '../../src/main/sources/mapping';
import type { FieldKinds, SyncRequest } from '../../src/main/sources/protocol';
import { runSync } from '../../src/main/sources/run';

const map = (item: unknown, mapping: SourceMapping, fields: FieldKinds = {}, own?: SourceMapping) =>
  mapRecord(item, { externalId: 'id', title: 'title', ...mapping }, fields, 0, { dropped: 0 }, {}, false, own);

describe('where a path stops short', () => {
  it('names text, a number, true or a list read by name that a path steps into', () => {
    expect(blockedStep({ properties: { Date: 'March 3, 2026' } }, 'properties.Date.start')).toEqual({
      at: 'properties.Date',
      found: 'text'
    });
    expect(blockedStep({ a: { b: 0 } }, 'a.b.c')).toEqual({ at: 'a.b', found: 'number' });
    expect(blockedStep({ a: true }, 'a.b')).toEqual({ at: 'a', found: 'true' });
    expect(blockedStep({ tags: ['x'] }, 'tags.start')).toEqual({ at: 'tags', found: 'list' });
    expect(blockedStep({ items: [{ a: 'x' }] }, 'items[0].a.b')).toEqual({ at: 'items[0].a', found: 'text' });
    // Read as it always was.
    expect(readPath({ properties: { Date: 'March 3, 2026' } }, 'properties.Date.start')).toBeUndefined();
  });

  it('takes nothing there as nothing: a missing detail, null, false, blank text, an empty list, or a place past the end', () => {
    for (const a of [undefined, null, false, '', '  ', [], {}]) expect(blockedStep({ a }, 'a.b'), JSON.stringify(a)).toBeNull();
    expect(blockedStep({}, 'a.b.c')).toBeNull();
    expect(blockedStep({ a: ['x'] }, 'a[3].b')).toBeNull();
    // A number reads a set of details by its own key, as it always did.
    expect(readPath({ a: { 0: 'x' } }, 'a[0]')).toBe('x');
    expect(blockedStep({ a: { 1: 'x' } }, 'a[0].b')).toBeNull();
    // A path that reads, or the value itself not being an object, is no path stopped short.
    expect(blockedStep({ a: { b: 'x' } }, 'a.b')).toBeNull();
    expect(blockedStep('text', 'a.b')).toBeNull();
  });
});

describe('a mapped path a type change blocks', () => {
  it('refuses a date whose column became text, instead of syncing the record with no date', () => {
    const item = { id: 'p1', title: 'Compost heap', properties: { Date: 'March 3, 2026' } };
    expect(() => map(item, { publishedAt: 'properties.Date.start' })).toThrow(MappingError);
    expect(() => map(item, { publishedAt: 'properties.Date.start' })).toThrow(
      'record 1’s published date at properties.Date.start cannot be read: properties.Date is text, not an object'
    );
  });

  it('still reads a date as before, and nothing there as no date', () => {
    expect(
      map({ id: 'p1', title: 'A', properties: { Date: { start: '2026-03-03' } } }, { publishedAt: 'properties.Date.start' }).publishedAt
    ).toBe('2026-03-03');
    for (const Date of [null, undefined, '', false, [], { start: null }, {}])
      expect(map({ id: 'p1', title: 'A', properties: { Date } }, { publishedAt: 'properties.Date.start' }).publishedAt).toBeUndefined();
    expect(map({ id: 'p1', title: 'A' }, { publishedAt: 'properties.Date.start' }).publishedAt).toBeUndefined();
  });

  it('refuses every kind of detail, custom field, grouping and list whose path a type change blocks', () => {
    const item = { id: 'p1', title: 'A', meta: { photo: 'cover.jpg', count: 3, tags: ['x'], on: true } };
    expect(() => map(item, { author: 'meta.photo.name' })).toThrow(
      /record 1’s author at meta\.photo\.name cannot be read: meta\.photo is text/
    );
    expect(() => map(item, { values: { rating: 'meta.count.value' } }, { rating: 'number' })).toThrow(
      /record 1’s rating at meta\.count\.value cannot be read: meta\.count is a number/
    );
    expect(() => map(item, { values: { flag: 'meta.on.value' } }, { flag: 'boolean' })).toThrow(/meta\.on is true/);
    expect(() => map(item, { values: { label: 'meta.tags.name' } }, { label: 'string' })).toThrow(/meta\.tags is a list/);
    expect(() =>
      mapRecord(
        item,
        { externalId: 'id', title: 'title', terms: { tags: 'meta.photo.terms' } },
        {},
        0,
        { dropped: 0 },
        { tags: { x: 'X' } }
      )
    ).toThrow(/record 1’s tags at meta\.photo\.terms cannot be read: meta\.photo is text/);
  });

  it('refuses a list field whose path, row key or cell a type change blocks', () => {
    const fields: FieldKinds = { members: { type: 'list', cells: { name: 'string' }, max: 10 } };
    const list = (members: unknown, rowId?: string) =>
      map(
        { id: 'p1', title: 'A', team: { members } },
        { values: { members: { path: 'team.members.list', fields: { name: 'name' }, rowId } } },
        fields
      );
    expect(() => list('Ana, Ben')).toThrow(/record 1’s members at team\.members\.list cannot be read: team\.members is text/);
    expect(list(null).values?.members).toEqual([]);
    const rows = (members: unknown, cell: string, rowId?: string) =>
      map({ id: 'p1', title: 'A', members }, { values: { members: { path: 'members', fields: { name: cell }, rowId } } }, fields);
    expect(() => rows([{ person: 'Ana' }], 'person.name')).toThrow(
      /record 1’s members row 1’s name at person\.name cannot be read: person is text/
    );
    expect(() => rows([{ person: { name: 'Ana' }, key: 'k1' }], 'person.name', 'key.id')).toThrow(
      /row 1’s key at key\.id cannot be read: key is text/
    );
    expect(rows([{ person: null }], 'person.name').values?.members).toEqual([{ id: expect.stringMatching(/^i_[0-9a-f]{16}$/) }]);
  });

  it('reads a featured image’s alt text only when there is a picture', () => {
    const mapping: SourceMapping = { featuredImageUrl: 'photo.url', featuredImageAlt: 'photo.alt.text' };
    expect(() => map({ id: 'p1', title: 'A', photo: { url: 'https://a.example/x.jpg', alt: 'A sunset' } }, mapping)).toThrow(
      /featured image’s alt text at photo\.alt\.text cannot be read: photo\.alt is text/
    );
    expect(
      map({ id: 'p1', title: 'A', photo: { url: 'https://a.example/x.jpg', alt: { text: 'A sunset' } } }, mapping).featuredImage
    ).toMatchObject({
      $image: { url: 'https://a.example/x.jpg', alt: 'A sunset' }
    });
    // A picture taken out (Sanity's image with no asset) has no alt text to read, whatever its alt's path meets.
    const taken = map(
      { id: 'p1', title: 'A', photo: { _type: 'image', asset: null }, caption: 'A sunset' },
      { featuredImageUrl: 'photo', featuredImageAlt: 'caption.text' }
    );
    expect(taken.featuredImage).toBeUndefined();
  });

  it('reads a path the author did not map, the kind of source’s own, as nothing when it stops short', () => {
    const item = { id: 'p1', title: 'A', slug: 'kept-as-text' };
    expect(map(item, { slug: 'slug.current' }, {}, {}).slug).toBeUndefined();
    expect(() => map(item, { slug: 'slug.current' }, {}, { slug: 'slug.current' })).toThrow(
      /record 1’s address at slug\.current cannot be read/
    );
  });
});

describe('a sync whose mapped path a type change blocks', () => {
  const sync = (items: unknown[], req: Partial<SyncRequest>) =>
    runSync(
      { id: 1, adapter: 'sanity', config: {}, secrets: {}, known: {}, ...req },
      {
        adapters: { sanity: { origin: () => 'https://api.example', items: async () => items } } as never,
        env: {},
        fetchImage: async () => ({ bytes: new Uint8Array([1]), mime: 'image/png' })
      }
    );

  it('fails, saying which record and detail, in a sync and in a Test alike', async () => {
    const items = [{ _id: 'a', title: 'A', properties: { Date: 'March 3, 2026' } }];
    for (const mode of ['sync', 'sample'] as const) {
      const reply = await sync(items, { mode, mapping: { publishedAt: 'properties.Date.start' } });
      expect(reply, mode).toMatchObject({ ok: false, code: 'invalid' });
      expect(!reply.ok && reply.detail, mode).toMatch(/record 1’s published date at properties\.Date\.start cannot be read/);
      // A Test shows the records it read, so the author sees the text where the date was; a sync keeps none.
      if (mode === 'sample') expect(!reply.ok && reply.raw).toEqual(items);
      else expect(!reply.ok && reply.raw).toBeUndefined();
    }
  });

  it('reads Sanity’s own slug.current as nothing on a slug kept as text, and refuses it when the author maps it', async () => {
    const items = [{ _id: 'a', title: 'A', slug: 'kept-as-text' }];
    const implied = await sync(items, {});
    expect(implied.ok).toBe(true);
    expect(implied.ok && implied.records[0].slug).toBeUndefined();
    const mapped = await sync(items, { mapping: { slug: 'slug.current' } });
    expect(mapped).toMatchObject({ ok: false, code: 'invalid' });
    expect(!mapped.ok && mapped.detail).toMatch(/record 1’s address at slug\.current cannot be read: slug is text/);
  });
});
