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
import type { EntryDoc, OwnerRef, ProjectState } from '@shared/types';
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
    const relabel = await importInto(state, wxr([...homes('50'), ...definitions(relabelled)]));
    // The review says so, and imports it with the posts already here skipped too.
    expect(postImportPreview('r', relabel.plan).customFields!.map((f) => [f.name, f.relabel])).toEqual([
      ['statusCode', true],
      ['floorLabel', undefined]
    ]);
    expect(relabel.plan.customFields!.changes!.map((c) => [c.name, c.relabel])).toEqual([['statusCode', true]]);
    const skipped = applyOperations(state, planOperations(selectPlan(relabel.plan, 'skip'), new Map())).state;
    expect(skipped.collections.posts.settings.fields!.statusCode).toMatchObject({
      options: expect.arrayContaining([{ value: '10', label: 'Open for viewings' }])
    });
    state = relabel.state;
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

  it('takes ACF’s labels alone when its new choices are more than the field holds or a placed section’s choice lacks', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), wxr([...homes(), ...definitions()]));
    const many: Array<[number, string]> = [
      [10, 'Open for viewings'],
      ...Array.from({ length: 49 }, (_, i): [number, string] => [100 + i, `Code ${i}`])
    ];
    ({ state } = await importInto(state, wxr([...homes(), ...definitions(many)])));
    const f = state.collections.posts.settings.fields!.statusCode;
    expect(f.type === 'enum' && f.options).toEqual([NONE, { value: '10', label: 'Open for viewings' }, ...STATUS_OPTIONS.slice(2)]);

    // A section's heading level filled from an earlier import's choice field: a level the section lacks would break it.
    const POSTS: OwnerRef = { kind: 'template', id: 'posts' };
    let bound = applyOperations(createStarterState('business', 'Studio', false), [
      { type: 'theme.apply', themeId: 'foundation' },
      {
        type: 'collection.create',
        collectionId: 'posts',
        fields: {
          headingLevel: {
            type: 'enum',
            label: 'Heading level',
            description: sourceNote('heading_level'),
            default: 'h2',
            options: [
              { value: 'h2', label: 'Two' },
              { value: 'h3', label: 'Three' }
            ]
          }
        }
      }
    ] as EditOperation[]);
    const cta = applyOperations(bound.state, [
      { type: 'node.insert', owner: POSTS, parentId: null, componentId: 'cta.banner' }
    ] as EditOperation[]);
    bound = applyOperations(cta.state, [
      {
        type: 'node.setBinding',
        owner: POSTS,
        nodeId: cta.results[0].nodeId as string,
        field: 'prop',
        prop: 'headingLevel',
        binding: { $entry: 'field.headingLevel' }
      }
    ] as EditOperation[]);
    const levels = wxr([
      home(1, 'Grove cottage', 'grove-cottage', acf('heading_level', 'field_level', 'h3'), 'post'),
      acfField(
        903,
        'field_level',
        'Level',
        'heading_level',
        settings('radio', [
          ['h2', 'Subheading'],
          ['h3', 'Minor'],
          ['h9', 'Nine']
        ])
      )
    ]);
    const plan = planPostImport(bound.state, await readWordPress(levels, {}, undefined, undefined, false, ['post']), '2026-12-14', {
      customFields: ['heading_level']
    });
    expect(plan.problems).toEqual([]);
    const after = applyOperations(bound.state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    expect(after.collections.posts.settings.fields!.headingLevel).toMatchObject({
      options: [
        { value: 'h2', label: 'Subheading' },
        { value: 'h3', label: 'Minor' }
      ]
    });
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

  it('keeps a text field’s own default as a choice when it changes to one', async () => {
    let state = applyOperations(createStarterState('business', 'Studio', false), [
      {
        type: 'collection.create',
        collectionId: 'posts',
        fields: { floorLabel: { type: 'string', label: 'Floor', description: sourceNote('floor_label'), default: 'mezz' } }
      }
    ] as EditOperation[]).state;
    ({ state } = await importInto(state, wxr([...homes(), ...definitions()]), {
      customFields: ['floor_label'],
      convertFields: { floor_label: [{ own: 'string', kind: 'enum' }] }
    }));
    expect(state.collections.posts.settings.fields!.floorLabel).toMatchObject({
      type: 'enum',
      default: 'mezz',
      options: [NONE, { value: 'g', label: 'Ground floor' }, { value: 'lg', label: 'Lower ground' }, { value: 'mezz', label: 'mezz' }]
    });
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
    // Two fields' lists of the same choices are the same choices.
    expect(offerCustomFields([{ floor: a }, { floor: structuredClone(a) }], {}, new Set())[0]).toMatchObject({ type: 'enum' });
    // A blank choice is the choice of none, first whatever ACF's order.
    const blankLast = {
      value: 'g',
      acf: 'select',
      choices: [
        { value: 'g', label: 'Ground floor' },
        { value: '', label: '' }
      ]
    };
    expect(offerCustomFields([{ floor: blankLast }], {}, new Set())[0].options).toEqual([NONE, { value: 'g', label: 'Ground floor' }]);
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
    // A choice without a label is read again as one.
    const blank = phpUnserialize(acfSettingsKept(settings('radio', [['a  b', '']]))) as Obj;
    expect(blank.choices).toEqual({ 'a  b': '' });
    // Whole-number keys past what a JS number holds exactly keep their digits.
    const big = phpUnserialize(`a:2:{i:9007199254740992;s:1:"a";i:9007199254740993;s:1:"b";}`) as Obj;
    expect(orderedKeys(big)).toEqual(['9007199254740992', '9007199254740993']);
    expect(Object.keys(phpUnserialize(`a:1:{i:-9223372036854775808;s:1:"a";}`) as Obj)).toEqual(['-9223372036854775808']);
    expect(Object.values(big)).toEqual(['a', 'b']);
    // A field of another type keeps its type alone.
    expect(acfSettingsKept(`a:2:{${s('type')}${s('text')}${s('default_value')}${s('secret')}}`)).toBe('a:1:{s:4:"type";s:4:"text";}');
  });

  it('keeps every value of a repeated select, each with ACF’s label, as a list of choices (#6204)', async () => {
    const twice = (id: number, title: string, slug: string, values: string[]) =>
      home(id, title, slug, values.map((v) => meta('floor_label', v)).join('') + meta('_floor_label', 'field_floor'));
    const file = wxr([
      twice(1, 'Grove cottage', 'grove-cottage', ['g', 'lg']),
      twice(2, 'Mill loft', 'mill-loft', ['lg']),
      ...definitions()
    ]);
    const { plan, state } = await importInto(createStarterState('business', 'Studio', false), file);
    expect(postImportPreview('r', plan).customFields!.find((f) => f.key === 'floor_label')).toMatchObject({ type: 'enum', list: true });
    const options = [NONE, { value: 'g', label: 'Ground floor' }, { value: 'lg', label: 'Lower ground' }];
    expect(state.collections.posts.settings.fields!.floorLabel).toMatchObject({
      type: 'list',
      fields: { value: { type: 'enum', options } }
    });
    expect(entryNamed(state, 'Grove cottage').values.floorLabel).toMatchObject([{ value: 'g' }, { value: 'lg' }]);
    expect(entryNamed(state, 'Mill loft').values.floorLabel).toMatchObject([{ value: 'lg' }]);
    // A later import with a new choice takes it and its labels into the list's cell, and fills the same field.
    const later = wxr([
      twice(1, 'Grove cottage', 'grove-cottage', ['g', 'lg']),
      acfField(902, 'field_floor', 'Floor', 'floor_label', settings('select', [...FLOOR, ['top', 'Top floor']])),
      twice(3, 'Tower flat', 'tower-flat', ['top', 'g'])
    ]);
    const again = planPostImport(state, await read(later), '2026-12-15', { customFields: KEYS });
    const next = applyOperations(state, planOperations(selectPlan(again, 'update'), new Map())).state;
    expect(Object.keys(next.collections.posts.settings.fields!).filter((n) => n.startsWith('floorLabel'))).toEqual(['floorLabel']);
    expect(next.collections.posts.settings.fields!.floorLabel).toMatchObject({
      fields: { value: { options: [...options, { value: 'top', label: 'Top floor' }] } }
    });
    expect(entryNamed(next, 'Tower flat').values.floorLabel).toMatchObject([{ value: 'top' }, { value: 'g' }]);
  });
});
