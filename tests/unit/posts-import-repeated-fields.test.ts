/**
 * A WordPress custom field a post keeps more than once (#6204): `add_post_meta` under the same key again, which an
 * export holds as several `wp:postmeta` rows. Every value comes in, in order, as the rows of a list field; a field of
 * one value an earlier import made takes only the first, which the review says before the import, with how many more
 * and an example.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { customFieldValue, offerCustomFields, sourceNote } from '../../src/main/posts-import/custom-fields';
import { postMeta, repeatedMeta } from '../../src/main/posts-import/wordpress-meta';
import { customFieldsOf } from '../../src/main/posts-import/wordpress-fields';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-repeated-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Lettings</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const entry = (id: number, title: string, slug: string, extra: string) =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', 'rental')}${field('title', title)}${field('wp:post_name', slug)}${field('link', `https://old.example/rental/${slug}/`)}${field('wp:status', 'publish')}${field('wp:post_date', '2026-11-04 10:00:00')}<content:encoded><![CDATA[<p>${title}.</p>]]></content:encoded>${extra}`;

const SLOTS = ['Tue 09:30', 'Fri 15:00', 'Sat 11:45'];
const RENTALS = [
  entry(
    1,
    'The Print Room',
    'the-print-room',
    SLOTS.map((s) => meta('viewing_slot', s)).join('') +
      // An empty first row hides none after it, and repeated zeroes are values.
      meta('access_note', '') +
      meta('access_note', 'Key at reception') +
      meta('access_note', 'Ring twice') +
      meta('floor', '0') +
      meta('floor', '0') +
      // Kept twice with one value: still a list, as WordPress keeps it.
      meta('parking', '') +
      meta('parking', 'Bay 4') +
      meta('deposit', '950')
  ),
  entry(2, 'The Loft', 'the-loft', meta('viewing_slot', 'Mon 10:00') + meta('floor', '3') + meta('deposit', '1200'))
];
const KEYS = ['viewing_slot', 'access_note', 'floor', 'parking', 'deposit'];
const read = (items = RENTALS) => readWordPress(wxr(items), {}, undefined, undefined, false, ['rental']);

describe('a custom field a post keeps more than once (#6204)', () => {
  it('reads every value of a repeated key in order, past an empty first row, and again from what the review keeps', async () => {
    expect(
      repeatedMeta([
        ['a', '1'],
        ['b', '2'],
        ['a', '3']
      ])
    ).toEqual(new Map([['a', ['1', '3']]]));
    expect(repeatedMeta([['a', '1']])).toBeUndefined();
    // Without the rows, the first value alone, as before.
    const pairs: [string, string][] = [
      ['viewing_slot', 'Tue 09:30'],
      ['viewing_slot', 'Fri 15:00']
    ];
    expect(customFieldsOf(postMeta(pairs), new Map())).toEqual({ viewing_slot: { value: 'Tue 09:30' } });
    expect(customFieldsOf(postMeta(pairs), new Map(), repeatedMeta(pairs))).toEqual({
      viewing_slot: { value: 'Tue 09:30', more: [{ value: 'Fri 15:00' }] }
    });

    const source = await read();
    expect(source.posts[0].customFields).toEqual({
      viewing_slot: { value: 'Tue 09:30', more: [{ value: 'Fri 15:00' }, { value: 'Sat 11:45' }] },
      access_note: { value: 'Key at reception', more: [{ value: 'Ring twice' }] },
      floor: { value: '0', more: [{ value: '0' }] },
      parking: { value: 'Bay 4', more: [] },
      deposit: { value: '950' }
    });
    expect(source.posts[1].customFields).toEqual({
      viewing_slot: { value: 'Mon 10:00' },
      floor: { value: '3' },
      deposit: { value: '1200' }
    });
    const dir = mkdtempSync(join(scratch, 'kept-'));
    const first = await readWordPress(wxr(RENTALS), {}, undefined, undefined, false, ['rental'], undefined, {
      keep: join(dir, 'site.bin')
    });
    const again = await readWordPress(wxr(RENTALS), {}, undefined, undefined, false, ['rental'], undefined, {
      from: { file: join(dir, 'site.bin'), ...first.kept! }
    });
    expect(again.posts.map((p) => p.customFields)).toEqual(source.posts.map((p) => p.customFields));
  });

  it('makes a repeated key a list field and brings every value as a row, in order', async () => {
    const state = createStarterState('business', 'Lettings', false);
    const plan = planPostImport(state, await read(), '2026-12-14', { customFields: KEYS });
    expect(plan.problems).toEqual([]);
    expect(
      postImportPreview('r', plan).customFields!.map(({ key, type, count, list, firstOnly }) => [key, type, count, !!list, !!firstOnly])
    ).toEqual([
      ['viewing_slot', 'string', 2, true, false],
      ['access_note', 'string', 1, true, false],
      ['floor', 'number', 2, true, false],
      ['parking', 'string', 1, true, false],
      ['deposit', 'number', 2, false, false]
    ]);
    const ops = planOperations(plan, new Map());
    const create = ops.find((op) => op.type === 'collection.create') as { fields?: Record<string, unknown> };
    expect(create.fields?.viewingSlot).toEqual({
      type: 'list',
      label: 'Viewing slot',
      description: sourceNote('viewing_slot'),
      itemLabel: 'Viewing slot',
      titleField: 'value',
      fields: { value: { type: 'string', label: 'Viewing slot', default: '' } },
      default: []
    });
    expect(create.fields?.floor).toMatchObject({ type: 'list', fields: { value: { type: 'number', default: 0 } } });
    expect(create.fields?.deposit).toEqual({ type: 'number', label: 'Deposit', description: sourceNote('deposit') });

    const after = applyOperations(state, ops).state;
    const entries = Object.values(after.collections.posts.entries);
    const byTitle = (t: string) => entries.find((e) => e.title === t)!.values;
    const cells = (v: unknown) => (v as Array<{ value: unknown }>).map((r) => r.value);
    expect(cells(byTitle('The Print Room').viewingSlot)).toEqual(SLOTS);
    expect(cells(byTitle('The Print Room').accessNote)).toEqual(['Key at reception', 'Ring twice']);
    expect(cells(byTitle('The Print Room').floor)).toEqual([0, 0]);
    expect(cells(byTitle('The Print Room').parking)).toEqual(['Bay 4']);
    expect(byTitle('The Print Room').deposit).toBe(950);
    expect(cells(byTitle('The Loft').viewingSlot)).toEqual(['Mon 10:00']);
    expect(cells(byTitle('The Loft').floor)).toEqual([3]);

    // Imported again, the list the first import made is the key's own, filled again.
    const again = planPostImport(after, await read(), '2026-12-14', { customFields: KEYS });
    expect(postImportPreview('r', again).customFields!.find((f) => f.key === 'viewing_slot')).toMatchObject({
      name: 'viewingSlot',
      existing: true,
      list: true
    });
    const updated = applyOperations(after, planOperations(selectPlan(again, 'update'), new Map())).state;
    const print = Object.values(updated.collections.posts.entries).find((e) => e.title === 'The Print Room')!;
    expect(cells(print.values.viewingSlot)).toEqual(SLOTS);
    expect(Object.keys(updated.collections.posts.settings.fields!).filter((n) => n.startsWith('viewingSlot'))).toEqual(['viewingSlot']);
  });

  it('says before the import when a field of one value an earlier import made can take only the first', async () => {
    // An earlier import, when every post kept one slot, made a field of one value for it.
    let state: ProjectState = createStarterState('business', 'Lettings', false);
    const single = [entry(2, 'The Loft', 'the-loft', meta('viewing_slot', 'Mon 10:00'))];
    state = applyOperations(
      state,
      planOperations(planPostImport(state, await read(single), '2026-12-14', { customFields: ['viewing_slot'] }), new Map())
    ).state;
    expect(state.collections.posts.settings.fields!.viewingSlot.type).toBe('string');

    const plan = planPostImport(state, await read(), '2026-12-14', { customFields: ['viewing_slot'] });
    const offered = postImportPreview('r', plan).customFields!.find((f) => f.key === 'viewing_slot')!;
    expect(offered).toMatchObject({ existing: true, type: 'string', firstOnly: { posts: 1, extra: 2, example: SLOTS } });
    expect(offered.list).toBeUndefined();
    const print = plan.posts.find((p) => p.title === 'The Print Room')!;
    expect(print.notes).toContain(
      'Its Viewing slot has 3 values: only the first (“Tue 09:30”) came in, since the Posts collection’s Viewing slot field holds one.'
    );
    const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    expect(Object.values(after.collections.posts.entries).find((e) => e.title === 'The Print Room')!.values.viewingSlot).toBe('Tue 09:30');
  });

  it('keeps as many values as a list holds, and says how many were left', async () => {
    const many = Array.from({ length: 53 }, (_, i) => `Slot ${i + 1}`);
    const state = createStarterState('business', 'Lettings', false);
    const plan = planPostImport(
      state,
      await read([entry(1, 'The Print Room', 'the-print-room', many.map((s) => meta('viewing_slot', s)).join(''))]),
      '2026-12-14',
      { customFields: ['viewing_slot'] }
    );
    expect(plan.posts[0].notes).toContain('Its Viewing slot has 53 values: the first 50 came in, as many as the field holds.');
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const rows = Object.values(after.collections.posts.entries)[0].values.viewingSlot as unknown as Array<{ value: string }>;
    expect(rows.map((r) => r.value)).toEqual(many.slice(0, 50));
    expect((rows as unknown as Array<{ id: string }>).map((r) => r.id)).toEqual(many.slice(0, 50).map((_, i) => `r${i + 1}`));
  });

  it('sets a list of links to posts of the same import once their entries exist', async () => {
    const state = createStarterState('business', 'Lettings', false);
    const items = [
      entry(
        1,
        'The Print Room',
        'the-print-room',
        meta('see_also', 'https://old.example/rental/the-loft/') + meta('see_also', 'https://elsewhere.example/flats/')
      ),
      entry(2, 'The Loft', 'the-loft', '')
    ];
    const plan = planPostImport(state, await read(items), '2026-12-14', { customFields: ['see_also'] });
    expect(plan.problems).toEqual([]);
    expect(postImportPreview('r', plan).customFields![0]).toMatchObject({ key: 'see_also', type: 'link', list: true });
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const entries = Object.values(after.collections.posts.entries);
    const loft = entries.find((e) => e.title === 'The Loft')!;
    const rows = entries.find((e) => e.title === 'The Print Room')!.values.seeAlso as unknown as Array<{ value: unknown }>;
    expect(rows.map((r) => r.value)).toEqual([
      { type: 'entry', target: loft.id },
      { type: 'url', target: 'https://elsewhere.example/flats/' }
    ]);
  });

  it('leaves out a post’s values a list the author limited can’t hold, and nothing else', async () => {
    let state: ProjectState = createStarterState('business', 'Lettings', false);
    state = applyOperations(
      state,
      planOperations(planPostImport(state, await read([RENTALS[0]]), '2026-12-14', { customFields: ['viewing_slot'] }), new Map())
    ).state;
    const fields = state.collections.posts.settings.fields!;
    state = applyOperations(state, [
      { type: 'collection.update', collectionId: 'posts', fields: { ...fields, viewingSlot: { ...fields.viewingSlot, min: 2 } } }
    ] as never).state;
    const plan = planPostImport(state, await read(), '2026-12-14', { customFields: ['viewing_slot'] });
    expect(plan.posts.find((p) => p.title === 'The Loft')!.notes).toContain(
      'Its Viewing slot was left out: it has one value, and the Posts collection’s Viewing slot field holds at least 2.'
    );
    const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    expect(Object.values(after.collections.posts.entries).find((e) => e.title === 'The Loft')!.values.viewingSlot).toBeUndefined();
  });

  it('reads a list’s rows and a field of one value as the field an earlier import made takes them', () => {
    // A list of numbers takes a code as it is, or not at all: `00123` is no number.
    const numbers = {
      floor: {
        type: 'list',
        description: sourceNote('floor'),
        fields: { value: { type: 'number' } }
      }
    };
    const [floor] = offerCustomFields([{ floor: { value: '00123', more: [{ value: '2' }] } }], numbers, new Set(['floor']));
    expect(floor).toMatchObject({ name: 'floor', existing: true, list: true, type: 'number' });
    expect(customFieldValue(floor, { value: '00123' })).toBeUndefined();
    expect(customFieldValue(floor, { value: '2' })).toBe(2);
    // A new list of numbers takes every one a number field does.
    const [price] = offerCustomFields([{ price: { value: '123456789012345.25', more: [{ value: '2' }] } }], {}, new Set(['price']));
    expect(price).toMatchObject({ list: true, type: 'number' });
    expect(customFieldValue(price, { value: '123456789012345.25' })).toBe(123456789012345.25);
    // A field of one value takes only the first, so the values after it never make its kind a question.
    const [seats] = offerCustomFields(
      [{ seats: { value: '10', more: [{ value: 'TBD' }] } }],
      { seats: { type: 'number', label: 'Seats', description: sourceNote('seats') } },
      new Set(['seats'])
    );
    expect(seats).toMatchObject({ type: 'number', firstOnly: { posts: 1, extra: 1, example: ['10', 'TBD'] } });
    expect(seats.conflict).toBeUndefined();
    // Nor do they say what kind the export holds there: its first values alone do.
    const [site] = offerCustomFields(
      [{ seats: { value: 'https://a.example/', more: [{ value: 'TBD' }] } }],
      { seats: { type: 'number', label: 'Seats', description: sourceNote('seats') } },
      new Set(['seats'])
    );
    expect(site.conflict).toMatchObject({ kind: 'link', own: 'number' });
    // Of a key's fields that hold one value, the one of the kind its values are.
    const [rooms] = offerCustomFields(
      [{ rooms: { value: '2', more: [{ value: '3' }] } }],
      {
        roomsOpen: { type: 'boolean', description: sourceNote('rooms') },
        rooms: { type: 'number', description: sourceNote('rooms') }
      },
      new Set(['rooms'])
    );
    expect(rooms).toMatchObject({ name: 'rooms', type: 'number' });
  });

  describe('a ticked field a post already here no longer has (#6307)', () => {
    const slots = (v: unknown) => (v as Array<{ value: unknown }> | undefined)?.map((r) => r.value);
    const entryOf = (state: ProjectState, title: string) => Object.values(state.collections.posts.entries).find((e) => e.title === title)!;
    /** Both rentals imported with their slots, then exported again with The Print Room's as `print` and The Loft's moved. */
    const imported = async () => {
      const state = createStarterState('business', 'Lettings', false);
      return applyOperations(
        state,
        planOperations(planPostImport(state, await read(), '2026-12-14', { customFields: ['viewing_slot'] }), new Map())
      ).state;
    };
    const exported = (print: string) =>
      read([entry(1, 'The Print Room', 'the-print-room', print), entry(2, 'The Loft', 'the-loft', meta('viewing_slot', 'Wed 12:00'))]);

    for (const [how, print] of [
      ['every value taken away', ''],
      ['one explicitly empty value', meta('viewing_slot', '')]
    ] as const)
      it(`names the values here and takes them away on update: ${how}`, async () => {
        const state = await imported();
        expect(slots(entryOf(state, 'The Print Room').values.viewingSlot)).toEqual(SLOTS);
        const plan = planPostImport(state, await exported(print), '2026-12-14', { customFields: ['viewing_slot'] });
        const reviewed = postImportPreview('r', plan);
        const printRoom = reviewed.posts.find((p) => p.title === 'The Print Room')!;
        expect(printRoom.differs).toEqual(['fields']);
        expect(printRoom.compare?.fields).toEqual([{ label: 'Viewing slot', here: 'Tue 09:30, Fri 15:00, Sat 11:45', incoming: '' }]);
        expect(reviewed.posts.find((p) => p.title === 'The Loft')!.differs).toEqual(['fields']);

        const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
        expect(entryOf(after, 'The Print Room').values).not.toHaveProperty('viewingSlot');
        expect(slots(entryOf(after, 'The Loft').values.viewingSlot)).toEqual(['Wed 12:00']);
        // The same export again finds nothing left to change.
        const again = postImportPreview(
          'r',
          planPostImport(after, await exported(print), '2026-12-14', { customFields: ['viewing_slot'] })
        );
        expect(again.posts.map((p) => [p.title, p.differs])).toEqual([
          ['The Print Room', undefined],
          ['The Loft', undefined]
        ]);
      });

    it('leaves an unticked field and a post kept as it is as they are', async () => {
      const state = await imported();
      // Unticked: the values here stay, and the review says nothing of them.
      const unticked = planPostImport(state, await exported(''), '2026-12-14', { customFields: [] });
      expect(postImportPreview('r', unticked).posts.find((p) => p.title === 'The Print Room')!.differs).toBeUndefined();
      const kept = applyOperations(state, planOperations(selectPlan(unticked, 'update'), new Map())).state;
      expect(slots(entryOf(kept, 'The Print Room').values.viewingSlot)).toEqual(SLOTS);
      // Kept as it is in the review, the post is not updated at all.
      const ticked = planPostImport(state, await exported(''), '2026-12-14', { customFields: ['viewing_slot'] });
      const print = entryOf(state, 'The Print Room').id;
      const keep = applyOperations(state, planOperations(selectPlan(ticked, 'update', new Set([print])), new Map())).state;
      expect(slots(entryOf(keep, 'The Print Room').values.viewingSlot)).toEqual(SLOTS);
    });

    it('keeps the values here when the export holds one no field can be read from, read again or not', async () => {
      const state = await imported();
      const serialized = meta('viewing_slot', 'a:1:{i:0;s:9:"Tue 09:30";}');
      const dir = mkdtempSync(join(scratch, 'held-'));
      const items = [
        entry(1, 'The Print Room', 'the-print-room', serialized),
        entry(2, 'The Loft', 'the-loft', meta('viewing_slot', 'Wed 12:00'))
      ];
      const first = await readWordPress(wxr(items), {}, undefined, undefined, false, ['rental'], undefined, {
        keep: join(dir, 'site.bin')
      });
      const again = await readWordPress(wxr(items), {}, undefined, undefined, false, ['rental'], undefined, {
        from: { file: join(dir, 'site.bin'), ...first.kept! }
      });
      for (const source of [first, again]) {
        expect(source.posts[0].heldFields).toEqual(['viewing_slot']);
        const plan = planPostImport(state, source, '2026-12-14', { customFields: ['viewing_slot'] });
        expect(postImportPreview('r', plan).posts.find((p) => p.title === 'The Print Room')!.differs).toBeUndefined();
        const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
        expect(slots(entryOf(after, 'The Print Room').values.viewingSlot)).toEqual(SLOTS);
      }
    });
  });
});
