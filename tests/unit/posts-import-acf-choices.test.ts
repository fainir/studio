/**
 * An ACF select's, radio buttons' or button group's choices in a WordPress export (#6205): a field whose every value ACF
 * says is one of the same choices becomes a choice field keeping each post's stored value with the label its editors
 * saw, so the Inspector offers the labels and the website shows them. An export without the definitions says nothing of
 * choices, and the import guesses none.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { entryFieldValue } from '@shared/entry-fields';
import type { EditOperation } from '@shared/ops';
import type { EntryDoc, ProjectState } from '@shared/types';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { offerCustomFields, sourceNote } from '../../src/main/posts-import/custom-fields';
import { acfSettingsKept } from '../../src/main/posts-import/wordpress-fields';
import { orderedKeys, phpUnserialize, type Obj } from '../../src/main/posts-import/siteorigin';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-choices-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Grove</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const acf = (name: string, key: string, value: string) => meta(name, value) + meta(`_${name}`, key);
const home = (id: number, title: string, slug: string, extra: string, type = 'property') =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', `https://old.example/${type}/${slug}/`)}${field('wp:status', 'publish')}${field('wp:post_date', '2026-11-04 10:00:00')}<content:encoded><![CDATA[<p>${title}.</p>]]></content:encoded>${extra}`;

/** A PHP string as `serialize()` writes it, its length in bytes; a key that is a whole number as an integer. */
const s = (v: string) => `s:${Buffer.byteLength(v)}:"${v}";`;
const key = (k: string | number) => (typeof k === 'number' ? `i:${k};` : s(k));
/** An ACF field's settings with `choices`, written in their order. */
const settings = (type: string, choices: Array<[string | number, string]>, extra = '') =>
  `a:${3 + (extra ? 1 : 0)}:{${s('type')}${s(type)}${s('choices')}a:${choices.length}:{${choices.map(([k, l]) => key(k) + s(l)).join('')}}${s('required')}i:0;${extra}}`;
const acfField = (id: number, fieldKey: string, label: string, name: string, content: string) =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', 'acf-field')}${field('title', label)}${field('wp:post_name', fieldKey)}${field('wp:status', 'publish')}${field('wp:post_parent', '900')}<excerpt:encoded><![CDATA[${name}]]></excerpt:encoded><content:encoded><![CDATA[${content}]]></content:encoded>`;

const STATUS: Array<[number, string]> = [
  [10, 'Available for visits'],
  [20, 'Application received'],
  [30, 'Let agreed'],
  [40, 'Repairs in progress']
];
const FLOOR: Array<[string, string]> = [
  ['g', 'Ground floor'],
  ['lg', 'Lower ground']
];
const definitions = (status = STATUS) => [
  acfField(901, 'field_status', 'Availability', 'status_code', settings('radio', status)),
  acfField(902, 'field_floor', 'Floor', 'floor_label', settings('select', FLOOR))
];
const homes = (status = '10', floor = 'g') => [
  home(1, 'Grove cottage', 'grove-cottage', acf('status_code', 'field_status', status) + acf('floor_label', 'field_floor', floor)),
  home(2, 'Mill loft', 'mill-loft', acf('status_code', 'field_status', '30') + acf('floor_label', 'field_floor', 'lg'))
];
const KEYS = ['status_code', 'floor_label'];
const read = (file: string) => readWordPress(file, {}, undefined, undefined, false, ['property']);
const importInto = async (state: ProjectState, file: string, choices: Record<string, unknown> = {}) => {
  const plan = planPostImport(state, await read(file), '2026-12-14', { customFields: KEYS, ...choices });
  expect(plan.problems).toEqual([]);
  return { plan, state: applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state };
};
const entryNamed = (state: ProjectState, title: string) => Object.values(state.collections.posts.entries).find((e) => e.title === title)!;
/** A field's value as the website shows it. */
const shown = (state: ProjectState, entry: EntryDoc, name: string) =>
  entryFieldValue({ state, collection: state.collections.posts, entry, neighbours: {} as never }, `field.${name}`);
const NONE = { value: '', label: 'None' };
const STATUS_OPTIONS = [NONE, ...STATUS.map(([value, label]) => ({ value: String(value), label }))];

describe('ACF select and radio choices (#6205)', () => {
  it('makes each a choice field that keeps the stored value and shows ACF’s label', async () => {
    const source = await read(wxr([...homes(), ...definitions()]));
    expect(source.posts[0].customFields).toEqual({
      status_code: { value: '10', acf: 'radio', label: 'Availability', choices: STATUS_OPTIONS.slice(1) },
      floor_label: { value: 'g', acf: 'select', label: 'Floor', choices: FLOOR.map(([value, label]) => ({ value, label })) }
    });
    const { plan, state } = await importInto(createStarterState('business', 'Studio', false), wxr([...homes(), ...definitions()]));
    expect(postImportPreview('r', plan).customFields!.map((f) => [f.name, f.type])).toEqual([
      ['statusCode', 'enum'],
      ['floorLabel', 'enum']
    ]);
    expect(state.collections.posts.settings.fields).toEqual({
      statusCode: { type: 'enum', label: 'Availability', description: sourceNote('status_code'), options: STATUS_OPTIONS, default: '' },
      floorLabel: {
        type: 'enum',
        label: 'Floor',
        description: sourceNote('floor_label'),
        options: [NONE, { value: 'g', label: 'Ground floor' }, { value: 'lg', label: 'Lower ground' }],
        default: ''
      }
    });
    // Each value as WordPress keeps it: a code that reads as a number stays text.
    const cottage = entryNamed(state, 'Grove cottage');
    expect(cottage.values).toEqual({ statusCode: '10', floorLabel: 'g' });
    expect(entryNamed(state, 'Mill loft').values).toEqual({ statusCode: '30', floorLabel: 'lg' });
    // The website shows the label.
    expect(shown(state, cottage, 'statusCode')).toBe('Available for visits');
    expect(shown(state, cottage, 'floorLabel')).toBe('Ground floor');
    // Only a value one of its choices is taken: an author can't type any other.
    expect(() =>
      applyOperations(state, [
        { type: 'entry.update', collectionId: 'posts', entryId: cottage.id, values: { statusCode: '99' } }
      ] as EditOperation[])
    ).toThrow(/must be one of/);
  });

  it('keeps ACF’s order of keys that read as numbers, and a code with a leading zero as written', async () => {
    const mixed: Array<[string | number, string]> = [
      [10, 'Ten'],
      [2, 'Two'],
      ['02', 'Zero two'],
      ['b', 'Bee']
    ];
    const file = wxr([
      home(1, 'Grove cottage', 'grove-cottage', acf('status_code', 'field_status', '02')),
      acfField(901, 'field_status', 'Availability', 'status_code', settings('button_group', mixed))
    ]);
    const { state } = await importInto(createStarterState('business', 'Studio', false), file);
    const f = state.collections.posts.settings.fields!.statusCode;
    expect(f.type === 'enum' && f.options).toEqual([NONE, ...mixed.map(([value, label]) => ({ value: String(value), label }))]);
    expect(entryNamed(state, 'Grove cottage').values).toEqual({ statusCode: '02' });
    // Keys 0, 1, 2... come back from PHP as a list: each its number.
    const listed = wxr([
      home(1, 'Grove cottage', 'grove-cottage', acf('floor_label', 'field_floor', '1')),
      acfField(
        902,
        'field_floor',
        'Floor',
        'floor_label',
        settings('select', [
          [0, 'Basement'],
          [1, 'Ground']
        ])
      )
    ]);
    const sourced = await read(listed);
    expect(sourced.posts[0].customFields!.floor_label.choices).toEqual([
      { value: '0', label: 'Basement' },
      { value: '1', label: 'Ground' }
    ]);
  });

  it('keeps a value ACF no longer lists as a choice of its own, and names a blank choice', async () => {
    const file = wxr([
      home(1, 'Grove cottage', 'grove-cottage', acf('status_code', 'field_status', '50')),
      home(2, 'Mill loft', 'mill-loft', acf('status_code', 'field_status', '20')),
      acfField(901, 'field_status', 'Availability', 'status_code', settings('radio', [['', ''], ...STATUS]))
    ]);
    const { state } = await importInto(createStarterState('business', 'Studio', false), file);
    const f = state.collections.posts.settings.fields!.statusCode;
    expect(f).toMatchObject({ type: 'enum', default: '' });
    expect(f.type === 'enum' && f.options).toEqual([...STATUS_OPTIONS, { value: '50', label: '50' }]);
    expect(entryNamed(state, 'Grove cottage').values).toEqual({ statusCode: '50' });
    expect(shown(state, entryNamed(state, 'Mill loft'), 'statusCode')).toBe('Application received');
  });

  it('takes ACF’s new labels and choices on a later import, keeping every choice entries have', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), wxr([...homes(), ...definitions()]));
    const relabelled: Array<[number, string]> = [
      [10, 'Open for viewings'],
      [20, 'Application received'],
      [40, 'Repairs in progress'],
      [50, 'Under offer']
    ];
    ({ state } = await importInto(state, wxr([...homes('50'), ...definitions(relabelled)])));
    const f = state.collections.posts.settings.fields!.statusCode;
    // Let agreed stays: the Mill loft still has it.
    expect(f.type === 'enum' && f.options).toEqual([
      NONE,
      { value: '10', label: 'Open for viewings' },
      { value: '20', label: 'Application received' },
      { value: '30', label: 'Let agreed' },
      { value: '40', label: 'Repairs in progress' },
      { value: '50', label: 'Under offer' }
    ]);
    expect(Object.keys(state.collections.posts.settings.fields!)).toEqual(['statusCode', 'floorLabel']);
    expect(entryNamed(state, 'Grove cottage').values).toEqual({ statusCode: '50', floorLabel: 'g' });
    expect(shown(state, entryNamed(state, 'Grove cottage'), 'statusCode')).toBe('Under offer');
    // The same export again changes nothing of the field.
    const again = await importInto(state, wxr([...homes('50'), ...definitions(relabelled)]));
    expect(planOperations(selectPlan(again.plan, 'update'), new Map()).some((op) => op.type === 'collection.update')).toBe(false);
  });

  it('guesses no choices from an export without the field definitions', async () => {
    let { state, plan } = await importInto(createStarterState('business', 'Studio', false), wxr(homes()));
    expect(postImportPreview('r', plan).customFields!.map((f) => [f.name, f.type])).toEqual([
      ['statusCode', 'number'],
      ['floorLabel', 'string']
    ]);
    expect(state.collections.posts.settings.fields).toMatchObject({ statusCode: { type: 'number' }, floorLabel: { type: 'string' } });
    // A later full export says they are choices: the author may change each, every code an entry has kept as a choice.
    state = applyOperations(state, [
      { type: 'entry.create', collectionId: 'posts', entryId: 'barn', title: 'Barn', slug: 'barn', values: { floorLabel: 'ug' } }
    ] as EditOperation[]).state;
    ({ state, plan } = await importInto(state, wxr([...homes(), ...definitions()]), {
      convertFields: { status_code: [{ own: 'number', kind: 'enum' }], floor_label: [{ own: 'string', kind: 'enum' }] }
    }));
    expect(
      postImportPreview('r', plan).customFields!.map((f) => [f.name, f.type, f.conflict?.kind, f.conflict?.conversion?.chosen])
    ).toEqual([
      ['statusCode', 'enum', 'enum', true],
      ['floorLabel', 'enum', 'enum', true]
    ]);
    expect(postImportPreview('r', plan).customFields![0].conflict!.conversion!.example).toEqual({ from: '10', to: 'Available for visits' });
    expect(state.collections.posts.settings.fields).toMatchObject({
      statusCode: { type: 'enum', options: STATUS_OPTIONS },
      floorLabel: {
        type: 'enum',
        options: [NONE, { value: 'g', label: 'Ground floor' }, { value: 'lg', label: 'Lower ground' }, { value: 'ug', label: 'ug' }]
      }
    });
    expect(entryNamed(state, 'Grove cottage').values).toEqual({ statusCode: '10', floorLabel: 'g' });
    expect(state.collections.posts.entries.barn.values).toEqual({ floorLabel: 'ug' });
    // Then an export without them again leaves the choice fields as they are, filled with the codes.
    ({ state, plan } = await importInto(state, wxr(homes('20', 'lg'))));
    expect(state.collections.posts.settings.fields).toMatchObject({ statusCode: { type: 'enum' }, floorLabel: { type: 'enum' } });
    expect(entryNamed(state, 'Grove cottage').values).toEqual({ statusCode: '20', floorLabel: 'lg' });
  });

  it('offers no choices for a select of several, nor for one name two fields keep with other choices', async () => {
    const several = settings('select', FLOOR, `${s('multiple')}i:1;`);
    const source = await read(
      wxr([
        home(1, 'Grove cottage', 'grove-cottage', acf('floor_label', 'field_floor', 'g')),
        acfField(902, 'field_floor', 'Floor', 'floor_label', several)
      ])
    );
    expect(source.posts[0].customFields!.floor_label).toEqual({ value: 'g', acf: 'select', label: 'Floor' });
    const a = { value: 'g', acf: 'select', choices: [{ value: 'g', label: 'Ground floor' }] };
    const b = { value: 'g', acf: 'select', choices: [{ value: 'g', label: 'Garden level' }] };
    expect(offerCustomFields([{ floor: a }, { floor: b }], {}, new Set())[0]).toMatchObject({ type: 'string' });
    expect(offerCustomFields([{ floor: a }, { floor: { value: 'g' } }], {}, new Set())[0]).toMatchObject({ type: 'string' });
    expect(offerCustomFields([{ floor: a }, { floor: a }], {}, new Set())[0]).toMatchObject({ type: 'enum' });
    // More choices than a choice field holds stay text.
    const many = { value: 'c1', acf: 'select', choices: Array.from({ length: 50 }, (_, i) => ({ value: `c${i}`, label: `C${i}` })) };
    expect(offerCustomFields([{ floor: many }], {}, new Set())[0]).toMatchObject({ type: 'string' });
  });

  it('keeps the choices, in their order, in what the review keeps of a field', () => {
    const kept = phpUnserialize(
      acfSettingsKept(
        settings('radio', [
          [10, 'Ten'],
          [2, 'Two'],
          ['g', 'Ground floor']
        ])
      )
    ) as Obj;
    expect(kept.type).toBe('radio');
    expect(orderedKeys(kept.choices as Obj)).toEqual(['10', '2', 'g']);
    expect(kept.choices).toEqual({ 10: 'Ten', 2: 'Two', g: 'Ground floor' });
    expect(Object.keys(kept)).toEqual(['type', 'choices']);
    // A field of another type keeps its type alone.
    expect(acfSettingsKept(`a:2:{${s('type')}${s('text')}${s('default_value')}${s('secret')}}`)).toBe('a:1:{s:4:"type";s:4:"text";}');
  });
});
