/**
 * A WordPress export's custom fields (#3879): the plain values its posts' ACF fields and own meta keep are offered, typed
 * from what ACF says of them or from the values, with plugins' and WordPress's own keys and the rows of repeaters left
 * out; those the author ticks become fields of the collection, each entry's value its post's.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { displayName, templateTrees } from '@engine/tree';
import { applyOperations } from '@pipeline/apply';
import { CONTENT_MODE_UNLOCK } from '@shared/content-mode';
import type { EditOperation } from '@shared/ops';
import type { ProjectState } from '@shared/types';
import { readWordPress, readWxr } from '../../src/main/posts-import/wxr';
import { readDumpSite, readWordPressDump } from '../../src/main/posts-import/wordpress-dump';
import { dumpOfSite } from './wordpress-dump-fixture';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { comparePost, fieldWords } from '../../src/main/posts-import/compare';
import { customFieldValue, offerCustomFields, sourceNote } from '../../src/main/posts-import/custom-fields';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-fields-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Studio</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const entry = (id: number, type: string, title: string, slug: string, extra = '') =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', `https://old.example/${type}/${slug}/`)}${field('wp:status', 'publish')}${field('wp:post_date', '2021-05-04 10:00:00')}<content:encoded><![CDATA[<p>${title} text.</p>]]></content:encoded>${extra}`;
/** An ACF field as an export defines it: its key the slug, its label the title, its name the excerpt, its settings serialized. */
const acfField = (id: number, key: string, label: string, name: string, type: string, parent = 900) =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', 'acf-field')}${field('title', label)}${field('wp:post_name', key)}${field('wp:status', 'publish')}${field('wp:post_parent', String(parent))}<excerpt:encoded><![CDATA[${name}]]></excerpt:encoded><content:encoded><![CDATA[a:2:{s:4:"type";s:${type.length}:"${type}";s:8:"required";i:0;}]]></content:encoded>`;
/** A value ACF keeps, with its reference row. */
const acf = (name: string, key: string, value: string) => meta(name, value) + meta(`_${name}`, key);

const EVENTS = [
  entry(
    1,
    'event',
    'Open day',
    'open-day',
    acf('event_date', 'field_date', '20240115') +
      acf('is_free', 'field_free', '1') +
      acf('ticket_code', 'field_code', '00123') +
      acf('venue_url', 'field_url', 'https://venue.example/hall') +
      acf('poster', 'field_poster', '45') +
      acf('speakers', 'field_speakers', '2') +
      acf('speakers_0_name', 'field_speaker_name', 'Ada') +
      acf('speakers_1_name', 'field_speaker_name', 'Grace') +
      meta('capacity', '120') +
      meta('room', 'Hall A') +
      meta('doors', '2024-01-15') +
      meta('featured', 'true') +
      meta('sessions', '1') +
      meta('sessions_0_title', 'Welcome') +
      meta('_edit_lock', '1700000000:1') +
      meta('_thumbnail_id', '') +
      meta('_yoast_wpseo_metadesc', 'An open day.') +
      meta('rank_math_title', 'Open day') +
      meta('panels_data', 'a:0:{}') +
      meta('footnotes', '[]') +
      meta('layout_options', 'a:1:{s:4:"wide";b:1;}') +
      meta('json_settings', '{"a":1}') +
      meta('notes', '[draft]') +
      meta('blank', '  ') +
      // A credential a plugin keeps in a post's meta is never offered.
      meta('stripe_api_key', 'sk_live_x') +
      meta('access_token', 'abc') +
      // A number with notes under its name, never a repeater: none counts as a row of it.
      meta('rating', '5') +
      meta('rating_2025_note', 'Excellent') +
      meta('rating_source', 'Panel') +
      // Rows of one counted under a number, beside a note numbered past its count.
      meta('steps', '1') +
      meta('steps_0_title', 'Arrive') +
      meta('steps_2024_note', 'Revised') +
      // Layouts kept serialized, beside a note numbered like a row of them that ACF keeps no reference for.
      meta('schedule', 'a:1:{i:0;s:4:"talk";}') +
      meta('schedule_2025_note', 'Moved') +
      // Rows counted under a name with a number of its own, and a field inside another that no row number names.
      meta('team_2026', '1') +
      meta('team_2026_0_name', 'Ada') +
      acf('host', 'field_host', 'Lin')
  ),
  entry(
    2,
    'event',
    'Night walk',
    'night-walk',
    acf('event_date', 'field_date', '20240230') +
      acf('is_free', 'field_free', '0') +
      meta('capacity', '40') +
      meta('room', 'Garden\nNorth side') +
      meta('featured', 'FALSE')
  ),
  acfField(901, 'field_date', 'Event date', 'event_date', 'date_picker'),
  acfField(902, 'field_free', 'Free entry', 'is_free', 'true_false'),
  acfField(903, 'field_code', 'Ticket code', 'ticket_code', 'text'),
  acfField(904, 'field_url', 'Venue website', 'venue_url', 'url'),
  acfField(905, 'field_poster', 'Poster', 'poster', 'image'),
  acfField(906, 'field_speakers', 'Speakers', 'speakers', 'repeater'),
  acfField(907, 'field_speaker_name', 'Name', 'name', 'text', 906),
  acfField(908, 'field_host', 'Host', 'host', 'text', 906)
];

describe('custom fields of a WordPress export (#3879)', () => {
  it('reads each post’s plain values, leaving out WordPress’s and plugins’ own keys, containers and the rows of repeaters', async () => {
    const source = await readWordPress(wxr(EVENTS), {}, undefined, undefined, false, ['event']);
    const [open, night] = source.posts;
    expect(open.customFields).toEqual({
      event_date: { value: '20240115', acf: 'date_picker', label: 'Event date' },
      is_free: { value: '1', acf: 'true_false', label: 'Free entry' },
      ticket_code: { value: '00123', acf: 'text', label: 'Ticket code' },
      venue_url: { value: 'https://venue.example/hall', acf: 'url', label: 'Venue website' },
      capacity: { value: '120' },
      room: { value: 'Hall A' },
      doors: { value: '2024-01-15' },
      featured: { value: 'true' },
      notes: { value: '[draft]' },
      rating: { value: '5' },
      rating_2025_note: { value: 'Excellent' },
      rating_source: { value: 'Panel' },
      steps_2024_note: { value: 'Revised' },
      schedule_2025_note: { value: 'Moved' }
    });
    expect(Object.keys(night.customFields!)).toEqual(['event_date', 'is_free', 'capacity', 'room', 'featured']);
    // Read again from what the review keeps between its choices (#3699), each post has the same fields, typed alike.
    const dir = mkdtempSync(join(tmpdir(), 'custom-fields-kept-'));
    try {
      const first = await readWordPress(wxr(EVENTS), {}, undefined, undefined, false, ['event'], undefined, {
        keep: join(dir, 'site.bin')
      });
      const again = await readWordPress(wxr(EVENTS), {}, undefined, undefined, false, ['event'], undefined, {
        from: { file: join(dir, 'site.bin'), ...first.kept! }
      });
      expect(again.posts.map((p) => p.customFields)).toEqual(source.posts.map((p) => p.customFields));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // The ACF field definitions themselves are left out, named as such, saying their values come all the same (#6125).
    expect(source.skipped).toContain(
      '8 ACF fields (“Event date”, “Free entry”, “Ticket code”, “Venue website”, “Poster”, “Speakers”, “Name” and “Host”): the fields’ ACF settings are not imported, but the values posts hold in them come with the posts when ticked under Custom fields.'
    );
  });

  it('reads the same fields again from what the review keeps, and keeps no credential of a post or a field', async () => {
    const pad = ' '.repeat(4200);
    const items = [
      // A true / false field whose settings hold a default a plugin's secret could be.
      `<wp:post_id>950</wp:post_id>${field('wp:post_type', 'acf-field')}${field('title', 'Doors open?')}${field('wp:post_name', 'field_open')}${field('wp:status', 'publish')}${field('wp:post_parent', '900')}<content:encoded><![CDATA[a:2:{s:4:"type";s:10:"true_false";s:13:"default_value";s:9:"sk_live_z";}]]></content:encoded>`,
      acfField(951, 'field_pin', 'Door code', 'door_code', 'password'),
      acfField(952, 'field_cast', 'Cast', 'cast', 'repeater'),
      entry(
        1,
        'event',
        'Open day',
        'open-day',
        // A repeater's count whose row is longer than a field holds, and layouts longer still beside a row ACF names.
        meta('team', '1') +
          meta('team_0_bio', 'b'.repeat(4200)) +
          meta('sections', `a:1:{i:0;s:${4300}:"${'s'.repeat(4300)}";}`) +
          acf('sections_0_name', 'field_name', 'Jane') +
          meta('venue', `${pad}Hall`) +
          meta('doors_open', '1') +
          meta('_doors_open', `${pad}field_open`) +
          acf('door_code', 'field_pin', '4711') +
          meta('secretary_name', 'Jane') +
          meta('co_author', 'Ada') +
          meta('redis_pass', 'sk_live_n') +
          meta('clientSecretArchive', 'sk_live_l') +
          meta('smtp_pw', 'sk_live_m') +
          meta('oauthAccessToken', 'sk_live_d') +
          meta('stripeWebhookSecret', 'sk_live_e') +
          meta('appPassword', 'sk_live_f') +
          meta('integration_settings', 'a:1:{s:3:"key";s:9:"sk_live_g";}') +
          // A count whose only row is a credential's: neither is a field, read the first time or again.
          meta('crew', '1') +
          meta('crew_0_auth', 'sk_live_h') +
          meta('JWTToken', 'sk_live_i') +
          meta('db_pass', 'sk_live_j') +
          meta('licensekey', 'sk_live_k') +
          meta('password', '007') +
          // A repeater whose count is longer than three digits, and an untyped row of it.
          acf('cast', 'field_cast', '1000') +
          meta('cast_0_name', 'Ada') +
          meta('api-key', 'sk_live_a') +
          meta('webhook_auth', 'sk_live_b') +
          meta('_webhook_auth', 'Bearer sk_live_c')
      )
    ];
    const dir = mkdtempSync(join(tmpdir(), 'custom-fields-kept-'));
    try {
      const keep = join(dir, 'site.bin');
      const first = await readWordPress(wxr(items), {}, undefined, undefined, false, ['event'], undefined, { keep });
      expect(first.posts[0].customFields).toEqual({
        venue: { value: 'Hall' },
        doors_open: { value: '1', acf: 'true_false', label: 'Doors open?' },
        secretary_name: { value: 'Jane' },
        co_author: { value: 'Ada' }
      });
      const again = await readWordPress(wxr(items), {}, undefined, undefined, false, ['event'], undefined, {
        from: { file: keep, ...first.kept! }
      });
      expect(again.posts[0].customFields).toEqual(first.posts[0].customFields);
      for (const secret of ['sk_live', '4711', '007']) expect(readFileSync(keep).includes(Buffer.from(secret)), secret).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('types each field by ACF, else by every value it has, and names it for the collection', async () => {
    const source = await readWordPress(wxr(EVENTS), {}, undefined, undefined, false, ['event']);
    const offers = offerCustomFields(
      source.posts.map((p) => p.customFields),
      {},
      new Set()
    );
    expect(offers.map(({ key, name, label, type, count }) => [key, name, label, type, count])).toEqual([
      ['event_date', 'eventDate', 'Event date', 'date', 2],
      ['is_free', 'isFree', 'Free entry', 'boolean', 2],
      // ACF says text: the leading zeros stay.
      ['ticket_code', 'ticketCode', 'Ticket code', 'string', 1],
      ['venue_url', 'venueUrl', 'Venue website', 'link', 1],
      ['capacity', 'capacity', 'Capacity', 'number', 2],
      ['room', 'room', 'Room', 'string', 2],
      ['doors', 'doors', 'Doors', 'date', 1],
      ['featured', 'featured', 'Featured', 'boolean', 2],
      ['notes', 'notes', 'Notes', 'string', 1],
      ['rating', 'rating', 'Rating', 'number', 1],
      ['rating_2025_note', 'rating2025Note', 'Rating 2025 note', 'string', 1],
      ['rating_source', 'ratingSource', 'Rating source', 'string', 1],
      ['steps_2024_note', 'steps2024Note', 'Steps 2024 note', 'string', 1],
      ['schedule_2025_note', 'schedule2025Note', 'Schedule 2025 note', 'string', 1]
    ]);
    // Every value counts: a number then a word is text. Two post types keeping one name as different ACF fields are read
    // from the values, as one field must hold both.
    expect(offerCustomFields([{ size: { value: '3' } }, { size: { value: 'Large' } }], {}, new Set())[0].type).toBe('string');
    expect(
      offerCustomFields([{ seats: { value: '120', acf: 'number' } }, { seats: { value: 'Standing only', acf: 'text' } }], {}, new Set())[0]
        .type
    ).toBe('string');
    // Nor does ACF's when a post keeps the same name without it.
    expect(offerCustomFields([{ seats: { value: '1', acf: 'true_false' } }, { seats: { value: '12' } }], {}, new Set())[0].type).toBe(
      'number'
    );
    expect(offers.find((o) => o.key === 'room')?.multiline).toBe(true);
    expect(offers.every((o) => !o.chosen)).toBe(true);

    // A name the collection has for another kind of field, a reserved one, and two keys of one name each get one of their own.
    const named = offerCustomFields(
      [
        {
          capacity: { value: 'Large' },
          class: { value: 'A' },
          prototype: { value: 'B' },
          'venue-url': { value: 'x' },
          venue_url: { value: 'y' },
          '2nd_floor': { value: 'z' }
        }
      ],
      { capacity: { type: 'number' } },
      new Set(['class'])
    );
    expect(named.map(({ key, name, chosen, existing }) => [key, name, chosen, !!existing])).toEqual([
      ['capacity', 'capacity2', false, false],
      ['class', 'wpClass', true, false],
      ['prototype', 'wpPrototype', false, false],
      ['venue-url', 'venueUrl', false, false],
      ['venue_url', 'venueUrl2', false, false],
      ['2nd_floor', 'field2ndFloor', false, false]
    ]);
    // Two keys that would share a field the author made, whatever order the export lists them in, never fill it:
    // neither writes over what the other brought before.
    for (const order of [
      ['venue_url', 'venue-url'],
      ['venue-url', 'venue_url']
    ]) {
      const both = offerCustomFields(
        [Object.fromEntries(order.map((k) => [k, { value: 'https://a.example/' }]))],
        { venueUrl: { type: 'link' } },
        new Set()
      );
      expect(Object.fromEntries(both.map((o) => [o.key, [o.name, !!o.existing]]))).toEqual({
        'venue-url': ['venueUrl2', false],
        venue_url: ['venueUrl3', false]
      });
    }
    // A field an import made for a key is that key's again, whatever its name, and never another key's.
    const again = offerCustomFields(
      [{ 'venue-url': { value: 'https://a.example/' }, venue_url: { value: 'https://b.example/' } }],
      {
        venueUrl: { type: 'link', description: sourceNote('venue_url') },
        venueUrl2: { type: 'link', description: sourceNote('venue-url') }
      },
      new Set()
    );
    expect(Object.fromEntries(again.map((o) => [o.key, [o.name, !!o.existing]]))).toEqual({
      'venue-url': ['venueUrl2', true],
      venue_url: ['venueUrl', true]
    });
    const newcomer = offerCustomFields(
      [{ 'venue-url': { value: 'https://a.example/' }, venue_url: { value: 'https://b.example/' } }],
      { venueUrl: { type: 'link', description: sourceNote('venue_url') } },
      new Set()
    );
    expect(Object.fromEntries(newcomer.map((o) => [o.key, [o.name, !!o.existing]]))).toEqual({
      'venue-url': ['venueUrl2', false],
      venue_url: ['venueUrl', true]
    });
    // A field with a hint may be an import's whose note the author changed: never filled by its name alone.
    expect(
      offerCustomFields(
        [{ venue_url: { value: 'https://a.example/' } }],
        { venueUrl: { type: 'link', description: 'The hall’s own site.' } },
        new Set()
      )[0]
    ).toMatchObject({ name: 'venueUrl2' });
    // A field an import made for a key is that key's whatever kind the export says (#6144). Values that are all of the
    // field's kind fill it as they are; ACF saying otherwise, or a value that isn't one, is a conflict for the author.
    const made = { seats: { type: 'number', label: 'Seats', description: sourceNote('seats') } };
    expect(
      offerCustomFields(
        [{ seats: { value: '0' } }, { seats: { value: '12' } }],
        { seats: { ...made.seats, type: 'boolean' } },
        new Set()
      )[0]
    ).toEqual(
      expect.objectContaining({
        name: 'seats',
        type: 'boolean',
        existing: true,
        conflict: { kind: 'number', own: 'boolean', field: 'Seats' }
      })
    );
    expect(offerCustomFields([{ seats: { value: '1' } }], { seats: { ...made.seats, type: 'boolean' } }, new Set())[0]).toEqual(
      expect.objectContaining({ name: 'seats', type: 'boolean', existing: true })
    );
    expect(offerCustomFields([{ seats: { value: '1' } }], { seats: { ...made.seats, type: 'boolean' } }, new Set())[0]).not.toHaveProperty(
      'conflict'
    );
    const coded = offerCustomFields([{ seats: { value: '00123', acf: 'text' } }], made, new Set(['seats']))[0];
    expect(coded).toMatchObject({ name: 'seats', type: 'number', conflict: { kind: 'string', own: 'number', acf: true, field: 'Seats' } });
    // Kept a number, a value the export says is text is taken only as it is: a code is never a number, nor is one with
    // more digits than a number keeps.
    expect(customFieldValue(coded, { value: '00123' })).toBeUndefined();
    expect(customFieldValue(coded, { value: '999999999999999.99' })).toBeUndefined();
    expect(customFieldValue(coded, { value: '1234567890123456' })).toBeUndefined();
    expect(customFieldValue(coded, { value: '123456789012345' })).toBe(123456789012345);
    expect(customFieldValue(coded, { value: '123' })).toBe(123);
    // Two ACF types of the same kind of field are that kind: text and a text area are both text.
    expect(
      offerCustomFields([{ seats: { value: '12', acf: 'text' } }, { seats: { value: '15', acf: 'textarea' } }], made, new Set())[0]
    ).toMatchObject({ type: 'number', conflict: { kind: 'string', own: 'number', acf: true } });
    // A field an import made that the author turned into a choice is still the key's: its values go in as text, which
    // the choice takes where they are its options. The import never changes it.
    const choice = offerCustomFields(
      [{ status: { value: 'sold' } }],
      { status: { type: 'enum', label: 'Status', description: sourceNote('status') } },
      new Set()
    )[0];
    expect(choice).toMatchObject({ name: 'status', type: 'string', existing: true });
    expect(choice).not.toHaveProperty('conflict');
    // A date field that includes a time takes a day and a time as it is.
    const doors = { type: 'date', label: 'Doors', description: sourceNote('doors') };
    const day = offerCustomFields([{ doors: { value: '2027-01-15T09:30' } }], { doors: { ...doors, time: true } }, new Set())[0];
    expect(day).toMatchObject({ name: 'doors', type: 'date' });
    expect(day).not.toHaveProperty('conflict');
    expect(customFieldValue(day, { value: '2027-01-15T09:30' })).toBe('2027-01-15T09:30');
    // One that is a day alone doesn't: the author settles it.
    expect(offerCustomFields([{ doors: { value: '2027-01-15T09:30' } }], { doors }, new Set())[0]).toMatchObject({
      name: 'doors',
      type: 'date',
      conflict: { own: 'date', field: 'Doors' }
    });
    // A word operations read as a key is never the value of a field named like one.
    expect(customFieldValue({ ...choice, name: 'field' }, { value: 'prototype' })).toBeUndefined();
    expect(customFieldValue({ ...choice, name: 'field' }, { value: 'sold' })).toBe('sold');
    // One key imported as two kinds over time: each kind is known again by its own field.
    const kinds = {
      seats: { type: 'number', description: sourceNote('seats') },
      seats2: { type: 'string', description: sourceNote('seats') }
    };
    expect(offerCustomFields([{ seats: { value: '12' } }], kinds, new Set())[0]).toMatchObject({ name: 'seats', existing: true });
    expect(offerCustomFields([{ seats: { value: 'Standing' } }], kinds, new Set())[0]).toMatchObject({ name: 'seats2', existing: true });
    // At most 200 are offered, but a ticked one always is.
    const many = offerCustomFields(
      [Object.fromEntries([...Array.from({ length: 250 }, (_, i) => [`k${i}`, { value: 'x' }]), ['late', { value: 'y' }]])],
      {},
      new Set(['late'])
    );
    expect([many.length, many.at(-1)?.key, many.at(-1)?.chosen]).toEqual([201, 'late', true]);
    // A number put on a name never lands on a field already there, nor on another key's own name.
    const numbered = offerCustomFields(
      [{ room2: { value: '8' }, room22: { value: '15' } }],
      { room2: { type: 'string' }, room22: { type: 'number' } },
      new Set()
    );
    expect(Object.fromEntries(numbered.map((o) => [o.key, [o.name, !!o.existing]]))).toEqual({
      room2: ['room23', false],
      room22: ['room22', true]
    });
    // The same name and kind is the collection's own field, filled in.
    expect(offerCustomFields([{ capacity: { value: '3' } }], { capacity: { type: 'number' } }, new Set())[0]).toMatchObject({
      name: 'capacity',
      existing: true
    });
  });

  it('brings nothing of them until ticked, then makes each ticked one a field and fills it in from each post', async () => {
    const state = createStarterState('business', 'Studio', false);
    const read = () => readWordPress(wxr(EVENTS), {}, undefined, undefined, false, ['event']);

    const unticked = planPostImport(state, await read(), '2026-12-06');
    expect(unticked.problems).toEqual([]);
    expect(postImportPreview('r', unticked).customFields?.map((f) => [f.key, f.chosen])).toContainEqual(['capacity', false]);
    const plain = planOperations(unticked, new Map());
    expect(plain.find((op) => op.type === 'collection.create')).not.toHaveProperty('fields');
    expect(plain.some((op) => op.type === 'entry.create' && 'values' in op)).toBe(false);

    const ticked = planPostImport(state, await read(), '2026-12-06', {
      customFields: ['event_date', 'is_free', 'ticket_code', 'venue_url', 'capacity', 'room', 'featured']
    });
    expect(ticked.problems).toEqual([]);
    expect(
      postImportPreview('r', ticked)
        .customFields?.filter((f) => f.chosen)
        .map((f) => f.name)
    ).toEqual(['eventDate', 'isFree', 'ticketCode', 'venueUrl', 'capacity', 'room', 'featured']);
    const ops = planOperations(ticked, new Map());
    const create = ops.find((op) => op.type === 'collection.create') as { fields?: Record<string, unknown> };
    // Each says which WordPress custom field it came from, which a later import knows it by.
    const from = (key: string) => ({ description: sourceNote(key) });
    expect(create.fields).toEqual({
      eventDate: { type: 'date', label: 'Event date', ...from('event_date') },
      isFree: { type: 'boolean', label: 'Free entry', ...from('is_free') },
      ticketCode: { type: 'string', label: 'Ticket code', ...from('ticket_code') },
      venueUrl: { type: 'link', label: 'Venue website', ...from('venue_url') },
      capacity: { type: 'number', label: 'Capacity', ...from('capacity') },
      room: { type: 'string', label: 'Room', ...from('room'), multiline: true },
      featured: { type: 'boolean', label: 'Featured', ...from('featured') }
    });
    // A day that isn't one is left out, and the post says so.
    expect(ticked.posts[1].notes).toContain('Its Event date (“20240230”) was left out: it is not a date.');

    const after = applyOperations(state, ops).state;
    const entries = Object.values(after.collections.posts.entries);
    const byTitle = (t: string) => entries.find((e) => e.title === t)!;
    expect(byTitle('Open day').values).toEqual({
      eventDate: '2024-01-15',
      isFree: true,
      ticketCode: '00123',
      venueUrl: { type: 'url', target: 'https://venue.example/hall' },
      capacity: 120,
      room: 'Hall A',
      featured: true
    });
    expect(byTitle('Night walk').values).toEqual({ isFree: false, capacity: 40, room: 'Garden\nNorth side', featured: false });
  });

  it('fills a field the collection has already, keeps its other fields, and updates the values of posts already here', async () => {
    let state: ProjectState = createStarterState('business', 'Studio', false);
    state = applyOperations(state, [
      {
        type: 'collection.create',
        collectionId: 'posts',
        fields: { capacity: { type: 'number', label: 'Seats', max: 100 }, subtitle: { type: 'string', label: 'Subtitle' } }
      }
    ]).state;
    const read = () => readWordPress(wxr(EVENTS), {}, undefined, undefined, false, ['event']);
    const first = planPostImport(state, await read(), '2026-12-06', { customFields: ['capacity', 'room'] });
    expect(first.problems).toEqual([]);
    // A value the collection's own field doesn't take is left out, and the post says so; the rest still come.
    expect(first.posts[0].notes).toContain(
      'Its Capacity (“120”) was left out: the Posts collection’s Capacity field doesn’t take it as it is.'
    );
    expect(postImportPreview('r', first).customFields?.find((f) => f.key === 'capacity')).toMatchObject({
      name: 'capacity',
      existing: true,
      chosen: true
    });
    const ops = planOperations(first, new Map());
    const update = ops.find((op) => op.type === 'collection.update') as { fields?: Record<string, { label: string }> };
    expect(Object.keys(update.fields!)).toEqual(['capacity', 'subtitle', 'room']);
    state = applyOperations(state, ops).state;
    expect(state.collections.posts.settings.fields?.capacity.label).toBe('Seats');
    const open = Object.values(state.collections.posts.entries).find((e) => e.title === 'Open day')!;
    expect(open.values).toEqual({ room: 'Hall A' });
    const night = Object.values(state.collections.posts.entries).find((e) => e.title === 'Night walk')!;
    expect(night.values).toEqual({ capacity: 40, room: 'Garden\nNorth side' });

    // Imported again with the values changed: updating puts the ticked field's over them and leaves the rest, skipping
    // leaves them all.
    const again = await readWordPress(
      wxr(EVENTS.map((i) => i.replace('<![CDATA[40]]>', '<![CDATA[45]]>').replace('<![CDATA[Hall A]]>', '<![CDATA[Hall B]]>'))),
      {},
      undefined,
      undefined,
      false,
      ['event']
    );
    const plan = planPostImport(state, again, '2026-12-06', { customFields: ['capacity'] });
    expect(
      planOperations(selectPlan(plan, 'skip'), new Map()).some(
        (op) => op.type === 'collection.update' || (op.type === 'entry.update' && 'values' in op)
      )
    ).toBe(false);
    const updated = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    const entry = (t: string) => Object.values(updated.collections.posts.entries).find((e) => e.title === t)!;
    expect(entry('Open day').values).toEqual({ room: 'Hall A' });
    expect(entry('Night walk').values).toEqual({ capacity: 45, room: 'Garden\nNorth side' });

    // A single-line field the collection has never takes text with line breaks run onto one line.
    let lined: ProjectState = applyOperations(createStarterState('business', 'Studio', false), [
      { type: 'collection.create', collectionId: 'posts', fields: { room: { type: 'string', label: 'Room' } } }
    ]).state;
    const roomPlan = planPostImport(lined, await read(), '2026-12-06', { customFields: ['room'] });
    expect(roomPlan.posts[1].notes).toContain(
      'Its Room (“Garden\nNorth side”) was left out: the Posts collection’s Room field doesn’t take it as it is.'
    );
    lined = applyOperations(lined, planOperations(roomPlan, new Map())).state;
    expect(
      Object.values(lined.collections.posts.entries)
        .map((e) => e.values.room ?? null)
        .sort()
    ).toEqual(['Hall A', null]);
  });
});

/**
 * The same WordPress site exported twice (#6144): first its properties alone, which carry their custom fields' values
 * but not ACF's definitions of them, then all of it, which carries both (and the other way round). Each meta key is one
 * field of the collection whichever export came first: never a second one beside it holding other values.
 */
describe('one meta key imported again with more or less of what ACF says of it (#6144)', () => {
  const KEYS = ['move_in', 'pets_allowed', 'on_show'];
  /** Each changed to the kind ACF says it is. */
  const TO_ACF = {
    move_in: [{ own: 'number', kind: 'date' }],
    pets_allowed: [{ own: 'number', kind: 'boolean' }],
    on_show: [{ own: 'number', kind: 'boolean' }]
  } as const;
  const home = (day: string, pets: string, show: string) =>
    entry(
      10,
      'property',
      'Harbour view',
      'harbour-view',
      acf('move_in', 'field_5f1movein', day) + acf('pets_allowed', 'field_pets', pets) + acf('on_show', 'field_show', show)
    );
  const definitions = [
    acfField(951, 'field_5f1movein', 'Available from', 'move_in', 'date_picker'),
    acfField(952, 'field_pets', 'Pet friendly', 'pets_allowed', 'true_false'),
    acfField(953, 'field_show', 'Open this weekend', 'on_show', 'true_false')
  ];
  /** Only the properties: their values, and no ACF definitions. */
  const propertiesOnly = (day: string, pets: string, show: string) => wxr([home(day, pets, show)]);
  /** All of it: the same values, with ACF's definitions of them. */
  const allContent = (day: string, pets: string, show: string) => wxr([home(day, pets, show), ...definitions]);
  const read = (file: string) => readWordPress(file, {}, undefined, undefined, false, ['property']);
  const importInto = async (state: ProjectState, file: string, choices: Record<string, unknown> = {}) => {
    const plan = planPostImport(state, await read(file), '2026-12-14', { customFields: KEYS, ...choices });
    expect(plan.problems).toEqual([]);
    return { plan, state: applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state };
  };
  const fieldsOf = (state: ProjectState) =>
    Object.fromEntries(Object.entries(state.collections.posts.settings.fields ?? {}).map(([name, f]) => [name, f.type]));
  const valuesOf = (state: ProjectState) => {
    const entries = Object.values(state.collections.posts.entries);
    expect(entries).toHaveLength(1);
    return entries[0].values;
  };

  it('fills the number fields a values-only export made when a later export says they are a date and yes or no', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), propertiesOnly('20270115', '1', '1'));
    expect(fieldsOf(state)).toEqual({ moveIn: 'number', petsAllowed: 'number', onShow: 'number' });
    ({ state } = await importInto(state, allContent('20270115', '1', '1')));
    ({ state } = await importInto(state, allContent('20270331', '0', '0')));
    // Still one field each, holding what the latest export says.
    expect(fieldsOf(state)).toEqual({ moveIn: 'number', petsAllowed: 'number', onShow: 'number' });
    expect(valuesOf(state)).toEqual({ moveIn: 20270331, petsAllowed: 0, onShow: 0 });
  });

  it('says where ACF and the field disagree, keeps the field’s kind unless the author changes it, and changes it whole', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), propertiesOnly('20270115', '1', '1'));
    // A home the export doesn't have, with a value of its own, and one with none.
    state = applyOperations(state, [
      {
        type: 'entry.create',
        collectionId: 'posts',
        entryId: 'cottage',
        title: 'Cottage',
        slug: 'cottage',
        values: { moveIn: 20261201, petsAllowed: 0 }
      },
      { type: 'entry.create', collectionId: 'posts', entryId: 'loft', title: 'Loft', slug: 'loft' }
    ] as EditOperation[]).state;
    const kept = await importInto(state, allContent('20270331', '0', '0'));
    const fields = postImportPreview('r', kept.plan).customFields!;
    expect(
      fields.map(({ key, name, type, conflict }) => [key, name, type, conflict?.kind, conflict?.own, conflict?.acf, conflict?.field])
    ).toEqual([
      ['move_in', 'moveIn', 'number', 'date', 'number', true, 'Move in'],
      ['pets_allowed', 'petsAllowed', 'number', 'boolean', 'number', true, 'Pets allowed'],
      ['on_show', 'onShow', 'number', 'boolean', 'number', true, 'On show']
    ]);
    // What changing each would do: every value the collection has in it, the Loft's default included.
    expect(fields[0].conflict!.conversion).toEqual({ chosen: false, values: 2, example: { from: '20270115', to: '2027-01-15' }, unset: 1 });
    expect(fields[1].conflict!.conversion).toEqual({ chosen: false, values: 2, example: { from: '1', to: 'yes' }, unset: 0 });
    expect(fields[2].conflict!.conversion).toEqual({ chosen: false, values: 1, example: { from: '1', to: 'yes' }, unset: 0 });
    // Kept, the fields stay numbers and take the export's values.
    expect(fieldsOf(kept.state)).toEqual({ moveIn: 'number', petsAllowed: 'number', onShow: 'number' });
    expect(kept.state.collections.posts.entries.cottage.values).toEqual({ moveIn: 20261201, petsAllowed: 0 });
    expect(Object.values(kept.state.collections.posts.entries).find((e) => e.title === 'Harbour view')!.values).toEqual({
      moveIn: 20270331,
      petsAllowed: 0,
      onShow: 0
    });

    // Changed, each field becomes the export's kind in its place, every entry's value with it; the posts updated take the
    // export's, and leaving them as they are still changes the field.
    for (const existing of ['update', 'skip'] as const) {
      const plan = planPostImport(state, await read(allContent('20270331', '0', '0')), '2026-12-14', {
        customFields: KEYS,
        convertFields: TO_ACF
      });
      expect(plan.problems).toEqual([]);
      expect(postImportPreview('r', plan).customFields!.map((f) => [f.type, f.conflict?.conversion?.chosen])).toEqual([
        ['date', true],
        ['boolean', true],
        ['boolean', true]
      ]);
      const after = applyOperations(state, planOperations(selectPlan(plan, existing), new Map())).state;
      expect(after.collections.posts.settings.fields).toMatchObject({
        moveIn: { type: 'date', label: 'Move in', description: sourceNote('move_in') },
        petsAllowed: { type: 'boolean', label: 'Pets allowed', description: sourceNote('pets_allowed') },
        onShow: { type: 'boolean', label: 'On show', description: sourceNote('on_show') }
      });
      expect(after.collections.posts.entries.cottage.values).toEqual({ moveIn: '2026-12-01', petsAllowed: false });
      expect(after.collections.posts.entries.loft.values).toEqual({});
      expect(Object.values(after.collections.posts.entries).find((e) => e.title === 'Harbour view')!.values).toEqual(
        existing === 'update'
          ? { moveIn: '2027-03-31', petsAllowed: false, onShow: false }
          : { moveIn: '2027-01-15', petsAllowed: true, onShow: true }
      );
      // Imported again, there is nothing left to choose.
      const again = planPostImport(after, await read(allContent('20270331', '0', '0')), '2026-12-14', { customFields: KEYS });
      expect(postImportPreview('r', again).customFields!.every((f) => f.existing && !f.conflict)).toBe(true);
    }
  });

  it('can’t change a field while an entry’s value has no equal of the new kind, or the change would undo what reads it', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), propertiesOnly('20270115', '1', '1'));
    state = applyOperations(state, [
      {
        type: 'entry.create',
        collectionId: 'posts',
        entryId: 'cottage',
        title: 'Cottage',
        slug: 'cottage',
        values: { moveIn: 5, onShow: 2 }
      },
      { type: 'collection.update', collectionId: 'posts', archiveSort: { field: 'field.petsAllowed', direction: 'desc' } }
    ] as EditOperation[]).state;
    const plan = planPostImport(state, await read(allContent('20270331', '0', '0')), '2026-12-14', {
      customFields: KEYS,
      convertFields: TO_ACF
    });
    expect(plan.problems).toEqual([]);
    expect(
      postImportPreview('r', plan).customFields!.map((f) => [f.type, f.conflict?.conversion?.chosen, f.conflict?.conversion?.blocked])
    ).toEqual([
      ['number', false, '“Cottage” has “5” in Move in, which isn’t a date.'],
      ['number', false, 'Posts reads Pets allowed for the order its index lists entries in, which changing its kind would undo.'],
      ['number', false, '“Cottage” has “2” in On show, which isn’t yes or no.']
    ]);
    // Nothing is changed: each field keeps its kind and takes the values that are of it.
    const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    expect(fieldsOf(after)).toEqual({ moveIn: 'number', petsAllowed: 'number', onShow: 'number' });
    expect(after.collections.posts.settings.archiveSort).toEqual({ field: 'field.petsAllowed', direction: 'desc' });
  });

  it('knows a field the author made that an import filled by its name, and changes nothing for a choice of another kind', async () => {
    // The author's own number field, filled by a values-only export: it takes the key's note.
    let state = applyOperations(createStarterState('business', 'Studio', false), [
      { type: 'collection.create', collectionId: 'posts', fields: { moveIn: { type: 'number', label: 'Move in' } } }
    ] as EditOperation[]).state;
    ({ state } = await importInto(state, propertiesOnly('20270115', '1', '1')));
    expect(state.collections.posts.settings.fields?.moveIn).toMatchObject({ type: 'number', description: sourceNote('move_in') });
    // A later full export knows it by that: no second field, and the author settles the kind.
    const plan = planPostImport(state, await read(allContent('20270331', '0', '0')), '2026-12-14', {
      customFields: KEYS,
      // Chosen for another kind than this export says: the field keeps its own.
      convertFields: { move_in: [{ own: 'number', kind: 'boolean' }], pets_allowed: [{ own: 'number', kind: 'boolean' }] }
    });
    expect(plan.problems).toEqual([]);
    expect(
      postImportPreview('r', plan).customFields!.map((f) => [f.name, f.type, f.conflict?.kind, f.conflict?.conversion?.chosen])
    ).toEqual([
      ['moveIn', 'number', 'date', false],
      ['petsAllowed', 'boolean', 'boolean', true],
      ['onShow', 'number', 'boolean', false]
    ]);
    const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    expect(fieldsOf(after)).toEqual({ moveIn: 'number', petsAllowed: 'boolean', onShow: 'number' });
  });

  it('changes blanks, authored defaults and plain links with the field, and says what else reads it', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), propertiesOnly('20270115', '1', '1'));
    state = applyOperations(state, [
      {
        type: 'collection.update',
        collectionId: 'posts',
        fields: {
          ...state.collections.posts.settings.fields,
          moveIn: { ...state.collections.posts.settings.fields!.moveIn, default: 20270101 }
        },
        browse: { filters: ['field.onShow'] }
      }
    ] as EditOperation[]).state;
    const plan = planPostImport(state, await read(allContent('20270331', '0', '0')), '2026-12-14', {
      customFields: KEYS,
      convertFields: TO_ACF
    });
    expect(plan.problems).toEqual([]);
    const [moveIn, , onShow] = postImportPreview('r', plan).customFields!;
    // An authored default becomes the same day, so no entry without a value shows anything else.
    expect(moveIn.conflict!.conversion).toMatchObject({ chosen: true, unset: 0 });
    expect(onShow.conflict!.conversion).toMatchObject({ chosen: true, uses: ['the filters and sort its index gives visitors'] });
    const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    expect(after.collections.posts.settings.fields?.moveIn).toMatchObject({ type: 'date', default: '2027-01-01' });
    expect(after.collections.posts.settings.browse).toEqual({ filters: ['field.onShow'] });

    // A link that says more of itself than its address is more than text keeps; a blank is a blank date.
    const links = applyOperations(createStarterState('business', 'Studio', false), [
      {
        type: 'collection.create',
        collectionId: 'posts',
        fields: {
          site: { type: 'link', label: 'Site', description: sourceNote('site') },
          day: { type: 'string', label: 'Day', description: sourceNote('day') }
        }
      },
      {
        type: 'entry.create',
        collectionId: 'posts',
        entryId: 'hall',
        title: 'Hall',
        slug: 'hall',
        values: { site: { type: 'url', target: 'https://hall.example/', newTab: true }, day: '' }
      }
    ] as EditOperation[]).state;
    const acfText = (name: string, key: string, type: string, value: string) =>
      wxr([entry(30, 'property', 'Gallery', 'gallery', acf(name, key, value)), acfField(960, key, name, name, type)]);
    for (const [file, key, blocked] of [
      [
        acfText('site', 'field_5f1site', 'text', 'https://gallery.example/'),
        'site',
        '“Hall” has a link in Site with settings of its own, which text can’t keep.'
      ],
      [acfText('day', 'field_5f1day', 'date_picker', '20270115'), 'day', undefined]
    ] as const) {
      const p = planPostImport(links, await read(file), '2026-12-14', {
        customFields: [key],
        convertFields: { [key]: [key === 'site' ? { own: 'link', kind: 'string' } : { own: 'string', kind: 'date' }] }
      });
      expect(p.problems).toEqual([]);
      expect(postImportPreview('r', p).customFields![0].conflict!.conversion?.blocked).toBe(blocked);
      if (!blocked)
        expect(applyOperations(links, planOperations(p, new Map())).state.collections.posts.entries.hall.values).toEqual({
          site: { type: 'url', target: 'https://hall.example/', newTab: true },
          day: ''
        });
    }
    // A link that is its address alone becomes that address as text.
    const plain = applyOperations(links, [
      { type: 'entry.update', collectionId: 'posts', entryId: 'hall', values: { site: { type: 'url', target: 'https://hall.example/' } } }
    ] as EditOperation[]).state;
    const p = planPostImport(plain, await read(acfText('site', 'field_5f1site', 'text', 'https://gallery.example/')), '2026-12-14', {
      customFields: ['site'],
      convertFields: { site: [{ own: 'link', kind: 'string' }] }
    });
    expect(postImportPreview('r', p).customFields![0].conflict!.conversion).toEqual({
      chosen: true,
      values: 1,
      example: { from: 'https://hall.example/', to: 'https://hall.example/' },
      unset: 0
    });
    expect(applyOperations(plain, planOperations(p, new Map())).state.collections.posts.entries.hall.values.site).toBe(
      'https://hall.example/'
    );
  });

  it('can’t change a field anything on the site reads from the entries, or any field in content mode', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), propertiesOnly('20270115', '1', '1'));
    state = applyOperations(state, [
      { type: 'collection.create', collectionId: 'events', fields: { onShow: { type: 'number', label: 'On show' } } }
    ] as EditOperation[]).state;
    const plan = async (s: ProjectState) =>
      postImportPreview(
        'r',
        planPostImport(s, await read(allContent('20270331', '0', '0')), '2026-12-14', { customFields: KEYS, convertFields: TO_ACF })
      ).customFields!;
    const says = (where: string, label: string, kind: string) =>
      `${where} reads ${label}, and may show or pick something else once it is ${kind}: take it out there before changing its kind.`;
    // A list on Home picks the posts by the number 1, by having a move-in day, and sorts them by being on show.
    const listed = structuredClone(state);
    const home = listed.pages[listed.site.homePageId];
    const node = Object.values(home.nodes).find((n) => n.kind === 'instance')!;
    const list = (query: object, fields = {}) => Object.assign(node, { listSources: { items: { query, fields } } });
    list({
      collectionId: 'posts',
      where: [
        { field: 'field.petsAllowed', op: 'eq', value: 1 },
        { field: 'field.moveIn', op: 'exists', value: true }
      ],
      sort: [{ field: 'field.onShow', direction: 'desc' }]
    });
    const where = `“${displayName(listed, node)}” in ${home.title}`;
    // Whatever it compares, or sorts by, the list may pick others: the author takes the field out of it first.
    for (const [f, label, kind] of [
      ['moveIn', 'Move in', 'a date'],
      ['petsAllowed', 'Pets allowed', 'yes or no'],
      ['onShow', 'On show', 'yes or no']
    ] as const)
      expect((await plan(listed)).find((x) => x.name === f)!.conflict!.conversion).toMatchObject({
        chosen: false,
        blocked: says(where, label, kind)
      });
    // So it is for a list that passes the field on to what it fills.
    list({ collectionId: 'posts' }, { label: 'field.onShow' });
    expect((await plan(listed))[2].conflict!.conversion).toMatchObject({ chosen: false, blocked: says(where, 'On show', 'yes or no') });
    // Another collection's field of the same name is that collection's.
    list({ collectionId: 'events' }, { label: 'field.onShow' });
    expect((await plan(listed))[2].conflict!.conversion).toMatchObject({ chosen: true });
    // A form question's choices named by the field read it; one of another collection's beside one of the posts' don't.
    const asked = structuredClone(state);
    const form = Object.values(asked.pages[asked.site.homePageId].nodes).find((n) => n.kind === 'instance')!;
    const choices = (sources: object) => Object.assign(form, { choiceSources: sources });
    choices({
      q1: { query: { collectionId: 'events' }, labelField: 'title' },
      q2: { query: { collectionId: 'posts' }, labelField: 'field.onShow' }
    });
    expect((await plan(asked))[2].conflict!.conversion).toMatchObject({
      chosen: false,
      blocked: says(`“${displayName(asked, form)}” in ${home.title}`, 'On show', 'yes or no')
    });
    choices({
      q1: { query: { collectionId: 'posts' }, labelField: 'title' },
      q2: { query: { collectionId: 'events' }, labelField: 'field.onShow' }
    });
    expect((await plan(asked))[2].conflict!.conversion?.blocked ?? '').not.toContain(' reads On show,');
    // A loop of the posts on Home shows each one's On show, and the layout shows a badge only for those on show.
    const looped = structuredClone(state);
    const page = looped.pages[looped.site.homePageId];
    Object.assign(page.nodes, {
      loop6144: { id: 'loop6144', kind: 'repeat', list: { $query: { collectionId: 'posts' } }, children: ['card6144'] },
      card6144: { id: 'card6144', kind: 'text', tag: 'p', text: { $item: 'field.onShow' } }
    });
    page.rootIds = [...page.rootIds, 'loop6144'];
    expect((await plan(looped))[2].conflict!.conversion).toMatchObject({
      chosen: false,
      blocked: says(`“${displayName(looped, page.nodes.card6144)}” in ${page.title}`, 'On show', 'yes or no')
    });
    // A page damaged by hand can't be read through: the review still reads, and the field keeps its kind.
    Object.assign(page.nodes, { box6144: { id: 'box6144', kind: 'element', tag: 'div', children: null } });
    page.rootIds = ['box6144', ...page.rootIds];
    expect((await plan(looped))[2].conflict!.conversion).toMatchObject({
      chosen: false,
      blocked: `${page.title} can’t be read through to tell whether it reads On show: fix it before changing the field’s kind.`
    });
    const shown = structuredClone(state);
    const layout = shown.collections.posts.settings.template!;
    const badge = Object.values(layout.nodes).find((n) => n.kind === 'text' && !JSON.stringify(n).includes('field.'))!;
    Object.assign(badge, { when: { $entry: 'field.onShow' } });
    const layoutName = templateTrees(shown).find((t) => t.owner.id === 'posts')!.label;
    expect((await plan(shown))[2].conflict!.conversion).toMatchObject({
      chosen: false,
      blocked: says(`“${displayName(shown, badge)}” in ${layoutName}`, 'On show', 'yes or no')
    });
    // A node damaged by hand is named by its ID, and the review still reads.
    Object.assign(badge, { tag: null });
    expect((await plan(shown))[2].conflict!.conversion?.blocked).toContain(' reads On show,');
    // Content mode keeps the collection's fields as they are: nothing can change, as the session would refuse it.
    const locked = { ...state, manifest: { ...state.manifest, editingMode: 'content' as const } };
    for (const f of await plan(locked))
      expect(f.conflict!.conversion).toMatchObject({ chosen: false, blocked: expect.stringContaining(CONTENT_MODE_UNLOCK) });
  });

  it('notes the author’s own field only outside content mode, so an update there changes only the entries', async () => {
    const base = applyOperations(createStarterState('business', 'Studio', false), [
      { type: 'collection.create', collectionId: 'posts', fields: { moveIn: { type: 'number', label: 'Move in' } } }
    ] as EditOperation[]).state;
    const locked = { ...base, manifest: { ...base.manifest, editingMode: 'content' as const } };
    const plan = planPostImport(locked, await read(propertiesOnly('20270115', '1', '1')), '2026-12-14', { customFields: ['move_in'] });
    expect(plan.customFields).not.toHaveProperty('unnoted');
    expect(planOperations(selectPlan(plan, 'update'), new Map()).some((op) => op.type === 'collection.update')).toBe(false);
  });

  it('can’t change a field the collection’s layout shows', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), propertiesOnly('20270115', '1', '1'));
    const layout = state.collections.posts.settings.template!;
    const text = Object.values(layout.nodes).find(
      (n) => n.kind === 'text' && typeof n.text === 'object' && n.text !== null && '$entry' in (n.text as object)
    )!;
    state = applyOperations(state, [
      {
        type: 'node.setBinding',
        owner: { kind: 'template', id: 'posts' },
        nodeId: text.id,
        field: 'text',
        binding: { $entry: 'field.moveIn' }
      }
    ] as EditOperation[]).state;
    const plan = planPostImport(state, await read(allContent('20270331', '0', '0')), '2026-12-14', {
      customFields: KEYS,
      convertFields: { move_in: [{ own: 'number', kind: 'date' }] }
    });
    expect(plan.problems).toEqual([]);
    expect(postImportPreview('r', plan).customFields![0].conflict!.conversion).toMatchObject({
      chosen: false,
      blocked: `“${displayName(state, text)}” in ${templateTrees(state).find((t) => t.owner.id === 'posts')!.label} reads Move in, and may show or pick something else once it is a date: take it out there before changing its kind.`
    });
    // Kept, what the layout shows is the export's value.
    const after = applyOperations(state, planOperations(selectPlan(plan, 'update'), new Map())).state;
    expect(Object.values(after.collections.posts.entries)[0].values.moveIn).toBe(20270331);
  });

  it('fills the date and yes-or-no fields a full export made from a later values-only export', async () => {
    let { state } = await importInto(createStarterState('business', 'Studio', false), allContent('20270115', '1', '1'));
    expect(fieldsOf(state)).toEqual({ moveIn: 'date', petsAllowed: 'boolean', onShow: 'boolean' });
    expect(valuesOf(state)).toEqual({ moveIn: '2027-01-15', petsAllowed: true, onShow: true });
    const { plan, state: after } = await importInto(state, propertiesOnly('20270331', '0', '0'));
    // Nothing to choose: every value reads as the kind of field it already has.
    expect(postImportPreview('r', plan).customFields?.map(({ key, name, type, existing }) => [key, name, type, !!existing])).toEqual([
      ['move_in', 'moveIn', 'date', true],
      ['pets_allowed', 'petsAllowed', 'boolean', true],
      ['on_show', 'onShow', 'boolean', true]
    ]);
    expect(postImportPreview('r', plan).customFields!.some((f) => f.conflict)).toBe(false);
    expect(fieldsOf(after)).toEqual({ moveIn: 'date', petsAllowed: 'boolean', onShow: 'boolean' });
    expect(valuesOf(after)).toEqual({ moveIn: '2027-03-31', petsAllowed: false, onShow: false });
  });
});

/**
 * A property imported again with its price and status changed at the source (#6226): the review names each custom field
 * that differs, with its value here and in the export, a zero, a no and empty text each told apart from none, and only
 * counts those that are the same and those this update leaves out.
 */
describe('the custom fields a post already here differs in (#6226)', () => {
  const house = (price: string, status: string, pets: string, floors: string, note: string) =>
    wxr([
      entry(
        12,
        'property',
        'Lantern House',
        'lantern-house',
        meta('price', price) +
          meta('listing_status', status) +
          acf('pets', 'field_pets', pets) +
          meta('floors', floors) +
          meta('agent_note', note) +
          meta('suburb', 'Oranjezicht') +
          meta('bedrooms', '3')
      ),
      acfField(961, 'field_pets', 'Pets allowed', 'pets', 'true_false')
    ]);
  const read = (file: string) => readWordPress(file, {}, undefined, undefined, false, ['property']);
  const ALL = ['price', 'listing_status', 'pets', 'floors', 'agent_note', 'suburb', 'bedrooms'];

  it('shows each changed field by its label beside both values, and counts the rest', async () => {
    let state: ProjectState = createStarterState('business', 'Haven', false);
    const first = planPostImport(state, await read(house('4250000', 'sale', '1', '2', 'Call Thandi')), '2026-12-14', {
      customFields: ALL
    });
    expect(first.problems).toEqual([]);
    state = applyOperations(state, planOperations(selectPlan(first, 'update'), new Map())).state;
    const id = Object.keys(state.collections.posts.entries)[0];
    const fields = state.collections.posts.settings.fields ?? {};
    const name = (key: string) => first.customFields!.offers.find((o) => o.key === key)!.name;
    // Renamed here, so the review names it as the project does; the suburb emptied here.
    state = applyOperations(state, [
      { type: 'entry.update', collectionId: 'posts', entryId: id, values: { [name('suburb')]: '' } } as EditOperation,
      {
        type: 'collection.update',
        collectionId: 'posts',
        fields: { ...fields, [name('price')]: { ...fields[name('price')], label: 'Price in rand' } }
      } as EditOperation
    ]).state;

    // Price, status and pets changed at the source; floors the same; the note left out of this update.
    const plan = planPostImport(state, await read(house('0', 'pending', '0', '2', 'Call Thandi')), '2026-12-14', {
      customFields: ['price', 'listing_status', 'pets', 'floors', 'suburb', 'bedrooms']
    });
    expect(plan.problems).toEqual([]);
    const p = plan.posts.find((x) => x.entryId === id)!;
    expect(p.existing?.differs).toEqual(['fields']);
    expect(p.existing?.compare?.fields).toEqual([
      { label: 'Price in rand', here: '4250000', incoming: '0' },
      { label: first.customFields!.offers.find((o) => o.key === 'listing_status')!.label, here: 'sale', incoming: 'pending' },
      { label: 'Pets allowed', here: 'Yes', incoming: 'No' },
      { label: first.customFields!.offers.find((o) => o.key === 'suburb')!.label, here: '', incoming: 'Oranjezicht', blank: { here: true } }
    ]);
    expect(p.existing?.compare?.customFields).toEqual({ same: 2, left: 1 });
    expect(postImportPreview('r', plan).posts.find((x) => x.title === 'Lantern House')?.compare?.customFields).toEqual({
      same: 2,
      left: 1
    });
    // Past a comparison's room, the rest are counted for the whole comparison to show.
    const as = selectPlan(plan, 'update').posts.find((x) => x.entryId === id)!;
    const brief = comparePost(
      state.collections.posts.entries[id],
      as,
      { media: () => undefined, assets: {}, termLabel: (_t, x) => x, groupingLabel: (t) => t, ...fieldWords(state, plan) },
      { chars: 1, paragraph: 300 }
    );
    expect(brief.compare?.fields.map((f) => f.label)).toEqual(['Price in rand']);
    expect(brief.compare?.customFields).toEqual({ same: 2, left: 1, more: 3 });
  });

  it('says what follows a link’s address and whether it opens in a new tab, so two links that differ never read the same', () => {
    const state: ProjectState = createStarterState('business', 'Haven', false);
    const page = Object.values(state.pages)[0];
    const { linkSaid } = fieldWords(state, {
      collection: { id: 'posts', name: 'Posts', route: '/blog', create: true },
      posts: [],
      pages: [{ pageId: 'p_new', title: 'Viewings', route: '/viewings' }]
    } as unknown as Parameters<typeof fieldWords>[1]);
    const a = linkSaid({ type: 'page', target: page.id, query: '?ref=1' });
    const b = linkSaid({ type: 'page', target: page.id, query: '?ref=2' });
    expect(a).not.toBe(b);
    expect(a).toContain('?ref=1');
    expect(linkSaid({ type: 'page', target: page.id, newTab: true })).toMatch(/, in a new tab$/);
    // A page the same import makes, not yet in the project, by its title.
    expect(linkSaid({ type: 'page', target: 'p_new' })).toBe('Viewings (/viewings)');
    // An entry's by its title, with what follows its address; an author's archive never reads as the index.
    expect(linkSaid({ type: 'entry', target: 'e_none', query: '?ref=2' })).toBe('e_none ?ref=2');
    const index = linkSaid({ type: 'collection', target: 'posts' });
    expect(linkSaid({ type: 'collection', target: 'posts', authorId: 'a_1' })).not.toBe(index);
  });
});

describe('custom fields of a WordPress database dump or backup (#6126)', () => {
  // A catalogue's posts as the issue's site keeps them: a code with leading zeroes, a number, a date, a true / false
  // that is false, multiline notes and a web address, beside keys that are WordPress's, a plugin's or a credential's.
  const CATALOGUE = [
    entry(
      1,
      'post',
      'Tide tile',
      'tide-tile',
      acf('tile_code', 'field_code', '00137') +
        acf('weight', 'field_weight', '0') +
        acf('made_on', 'field_made', '20240115') +
        acf('glazed', 'field_glazed', '0') +
        acf('notes', 'field_notes', 'Fired twice.\nKeep dry.') +
        acf('maker_url', 'field_url', 'https://maker.example/tide') +
        meta('colour', 'Sea') +
        meta('colour', 'Sand') +
        meta('_edit_lock', 'PRIVATE-edit-lock') +
        meta('stripe_api_key', 'PRIVATE-credential') +
        meta('wpseo_focuskw', 'PRIVATE-plugin') +
        meta('_cache', 'PRIVATE-underscore')
    ),
    entry(
      2,
      'post',
      'Plain tile',
      'plain-tile',
      acf('tile_code', 'field_code', '00002') +
        acf('glazed', 'field_glazed', '1') +
        // Read trimmed, however long its padding.
        meta('kiln', `${' '.repeat(4200)}North`) +
        // A count whose one row is a credential's, and a plugin's count whose row is a field's: neither offered alone.
        meta('crew', '1') +
        meta('crew_0_auth', 'PRIVATE-crew-auth') +
        // A plugin's value before its count is still the one read; a plugin's code is never held.
        meta('slide_template', 'default') +
        meta('slide_template', '1') +
        meta('wpseo_focuskw', '004217') +
        meta('slide_template_0_caption', 'Shore') +
        // An empty first reference: the one read, so the field is plain text, not ACF's.
        meta('_size', '') +
        acf('size', 'field_code', 'Large')
    ),
    // A page's fields are never read, so a dump keeps none of them.
    entry(3, 'page', 'About', 'about', meta('page_note', 'PRIVATE-page-field')),
    acfField(901, 'field_code', 'Tile code', 'tile_code', 'text'),
    acfField(902, 'field_weight', 'Weight', 'weight', 'number'),
    acfField(903, 'field_made', 'Made on', 'made_on', 'date_picker'),
    acfField(904, 'field_glazed', 'Glazed', 'glazed', 'true_false'),
    acfField(905, 'field_notes', 'Notes', 'notes', 'textarea'),
    acfField(906, 'field_url', 'Maker', 'maker_url', 'url')
  ];

  it('offers the same fields with the same values as an export of the same site, and keeps nothing else of the meta', async () => {
    const file = wxr(CATALOGUE);
    const exported = await readWordPress(file, {}, undefined, undefined, false, ['post']);
    const site = readWxr(readFileSync(file, 'utf8'), 'export.xml');
    const dumpFile = join(mkdtempSync(join(scratch, 'dump-')), 'site.sql');
    writeFileSync(dumpFile, dumpOfSite(site));
    const dumped = await readWordPressDump(dumpFile, {}, undefined, undefined, false, ['post']);
    if (!('posts' in dumped)) throw new Error('expected one site');

    const fields = (posts: typeof exported.posts) => posts.map((p) => [p.title, p.customFields]);
    expect(fields(dumped.posts)).toEqual(fields(exported.posts));
    expect(Object.keys(dumped.posts[1].customFields!)).toEqual(['tile_code', 'glazed', 'kiln', 'slide_template_0_caption', 'size']);
    expect(dumped.posts[1].customFields?.size).toEqual({ value: 'Large' });
    expect(dumped.posts.map((p) => p.heldFields)).toEqual(exported.posts.map((p) => p.heldFields));
    expect(dumped.posts[0].customFields).toEqual({
      tile_code: { value: '00137', acf: 'text', label: 'Tile code' },
      weight: { value: '0', acf: 'number', label: 'Weight' },
      made_on: { value: '20240115', acf: 'date_picker', label: 'Made on' },
      glazed: { value: '0', acf: 'true_false', label: 'Glazed' },
      notes: { value: 'Fired twice.\nKeep dry.', acf: 'textarea', label: 'Notes' },
      maker_url: { value: 'https://maker.example/tide', acf: 'url', label: 'Maker' },
      colour: { value: 'Sea', more: [{ value: 'Sand' }] }
    });
    // The review offers them as it does an export's, and says the ACF settings stay behind while the values come.
    const state = createStarterState('business', 'Studio', false);
    const offered = (read: typeof exported) => planPostImport(state, read, '2026-12-14').customFields?.offers;
    expect(offered(dumped)).toEqual(offered(exported));
    expect(offered(dumped)?.map((o) => [o.key, o.type])).toEqual([
      ['tile_code', 'string'],
      ['weight', 'number'],
      ['made_on', 'date'],
      ['glazed', 'boolean'],
      ['notes', 'string'],
      ['maker_url', 'link'],
      ['colour', 'string'],
      ['kiln', 'string'],
      ['slide_template_0_caption', 'string'],
      ['size', 'string']
    ]);
    expect(dumped.skipped.some((s) => s.includes('the values posts hold in them come with the posts'))).toBe(true);

    // Of the meta table, only the fields and ACF's references beside them are held: no plugin's, WordPress's or
    // credential's key, and no page's field.
    const held = await readDumpSite(() =>
      (async function* () {
        yield Buffer.from(dumpOfSite(site));
      })()
    );
    const json = JSON.stringify(held, (_, v) => (v instanceof Map ? Object.fromEntries(v) : v));
    expect(json.match(/PRIVATE-[a-z-]+/g)).toBeNull();
    expect(json).not.toContain('004217');
    expect(Object.fromEntries(held.items.find((i) => i.id === '1')!.meta)).toMatchObject({ tile_code: '00137', _tile_code: 'field_code' });
  });
});
