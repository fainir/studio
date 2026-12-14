/**
 * The Events Calendar's events in a WordPress import (#6155): a canceled or postponed event keeps its notice and why at
 * the top of its text, every event keeps when it is, what it costs and where apart from its publication date, and the
 * review names each for the author to check. An export, a database dump and what a review keeps of either read alike.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createStarterState } from '@catalogue/starters';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readWordPressDump } from '../../src/main/posts-import/wordpress-dump';
import { keptItem, keptSiteHeader, wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { planPostImport } from '../../src/main/posts-import/plan';
import type { WordPressSite } from '../../src/main/posts-import/wordpress-site';
import type { ParsedSource, SourcePost } from '../../src/main/posts-import/source';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-events-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const item = (id: number, type: string, title: string, slug: string, content: string, extra = '') =>
  `<item><wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', `https://old.example/event/${slug}/`)}${field('wp:status', 'publish')}${field('wp:post_date', '2026-10-19 09:00:00')}${field('wp:post_date_gmt', '2026-10-19 08:00:00')}<content:encoded><![CDATA[${content}]]></content:encoded>${extra}</item>`;
const schedule = (start: string, end: string) =>
  meta('_EventStartDate', start) +
  meta('_EventEndDate', end) +
  meta('_EventStartDateUTC', start) +
  meta('_EventEndDateUTC', end) +
  meta('_EventTimezone', 'Europe/London');

const BOOK = '<p>Bring an apron. <a href="https://old.example/book/">Reserve places</a></p>';

const EXPORT = `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Clay Rooms</title><link>https://old.example</link><language>en-GB</language><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${[
  item(
    11,
    'tribe_events',
    'Sundays in Clay',
    'sundays-in-clay',
    BOOK,
    schedule('2027-02-07 10:00:00', '2027-02-07 12:00:00') +
      meta('_tribe_events_status', 'canceled') +
      meta('_tribe_events_status_reason', 'The studio is closed for repairs. Tickets will be refunded.') +
      meta('_EventVenueID', '40')
  ),
  item(
    12,
    'tribe_events',
    'The Last Firing',
    'the-last-firing',
    BOOK,
    schedule('2027-03-01 18:00:00', '2027-03-01 21:00:00') +
      meta('_tribe_events_status', 'postponed') +
      meta('_tribe_events_status_reason', 'The kiln needs repairs. A new date will be announced.')
  ),
  item(
    13,
    'tribe_events',
    'Wheel School',
    'wheel-school',
    BOOK,
    schedule('2027-03-27 14:30:00', '2027-03-27 16:15:00') +
      meta('_EventCost', '27.50') +
      meta('_EventCurrencySymbol', '£') +
      meta('_EventCurrencyPosition', 'prefix') +
      meta('_EventVenueID', '40')
  ),
  item(
    14,
    'tribe_events',
    'Open studio',
    'open-studio',
    '<p>Drop in.</p>',
    schedule('2027-04-03 00:00:00', '2027-04-04 23:59:59') + meta('_EventAllDay', 'yes') + meta('_EventCost', '0')
  ),
  item(15, 'post', 'Studio news', 'studio-news', '<p>News.</p>'),
  // The venue comes after the events that name it, and its type is not chosen.
  item(40, 'tribe_venue', 'Clay &amp; Co Rooms', 'clay-rooms', '')
].join('')}</channel></rss>`;

async function read(site: WordPressSite): Promise<ParsedSource> {
  return wordpressSource(site, {
    label: 'export.xml',
    pictures: folderLookup('/nowhere', '/nowhere'),
    pages: {},
    postTypes: ['tribe_events'],
    readFrom: 'export'
  });
}

const byTitle = (src: ParsedSource, title: string): SourcePost => src.posts.find((p) => p.title === title)!;
/** The body's leading paragraphs as plain lines, each strong run marked. */
const lines = (p: SourcePost) =>
  p.body.map((b) => ('spans' in b ? b.spans.map((s) => (s.strong ? `**${s.text}**` : s.text)).join('') : b.type));

describe('The Events Calendar’s events in a WordPress import (#6155)', () => {
  it('opens a canceled or postponed event’s text with its notice and why, and writes each event’s schedule, cost and venue', async () => {
    const src = await read(readWxr(EXPORT, 'export.xml'));
    expect(src.posts.map((p) => p.title)).toEqual(['Sundays in Clay', 'The Last Firing', 'Wheel School', 'Open studio']);

    const canceled = byTitle(src, 'Sundays in Clay');
    expect(canceled.body[0]).toEqual({
      type: 'p',
      spans: [{ text: 'Canceled.', strong: true }, { text: ' The studio is closed for repairs. Tickets will be refunded.' }]
    });
    expect(lines(canceled)).toEqual([
      '**Canceled.** The studio is closed for repairs. Tickets will be refunded.',
      '**Original date:** 7 February 2027, 10:00 to 12:00',
      '**Venue:** Clay & Co Rooms',
      'Bring an apron. Reserve places'
    ]);
    // Still published, as the old site kept it so ticket holders find the notice, and still the date it was posted.
    expect([canceled.draft, canceled.date]).toEqual([false, '2026-10-19']);
    expect(canceled.notes[0]).toBe(
      'Its event was canceled on the old site, which said “The studio is closed for repairs. Tickets will be refunded.”. Its text now opens with that notice: check what it says, and any booking or ticket links in it.'
    );

    expect(lines(byTitle(src, 'The Last Firing')).slice(0, 2)).toEqual([
      '**Postponed.** The kiln needs repairs. A new date will be announced.',
      '**Original date:** 1 March 2027, 18:00 to 21:00'
    ]);
    expect(byTitle(src, 'The Last Firing').notes[0]).toMatch(/^Its event was postponed on the old site/);

    const scheduled = byTitle(src, 'Wheel School');
    expect(lines(scheduled)).toEqual([
      '**Date:** 27 March 2027, 14:30 to 16:15',
      '**Cost:** £27.50',
      '**Venue:** Clay & Co Rooms',
      'Bring an apron. Reserve places'
    ]);
    expect(scheduled.date).toBe('2026-10-19');
    expect(scheduled.notes).toEqual([
      'Its event’s date and time, cost and venue are written at the top of its text, as the old site showed them. The date it was published is when it was posted, not when the event is.'
    ]);

    expect(lines(byTitle(src, 'Open studio'))).toEqual(['**Date:** 3 April 2027 to 4 April 2027', '**Cost:** Free', 'Drop in.']);
  });

  it('names every event for the author to check before the import', async () => {
    const src = await read(readWxr(EXPORT, 'export.xml'));
    const plan = planPostImport(createStarterState('business', 'Studio', false), src, '2026-12-14');
    for (const title of ['Sundays in Clay', 'The Last Firing', 'Wheel School'])
      expect(plan.posts.find((p) => p.title === title)!.notes.length, title).toBeGreaterThan(0);
  });

  it('says what it could not read: a date that is none, and a venue the export leaves out', async () => {
    const site = readWxr(
      EXPORT.replace('2027-03-27 14:30:00', 'soon').replace(/<item><wp:post_id>40<\/wp:post_id>.*?<\/item>/, ''),
      'export.xml'
    );
    const scheduled = byTitle(await read(site), 'Wheel School');
    expect(lines(scheduled).slice(0, 1)).toEqual(['**Cost:** £27.50']);
    expect(scheduled.notes).toEqual([
      'Its event’s date (“soon”) could not be read, so its text doesn’t say when the event is.',
      'Its event’s venue is not in the export, so its text doesn’t name it.',
      'Its event’s cost is written at the top of its text, as the old site showed it. The date it was published is when it was posted, not when the event is.'
    ]);
  });

  it('reads the same events from what a review keeps of the export', async () => {
    const site = readWxr(EXPORT, 'export.xml');
    const kept: WordPressSite = { ...keptSiteHeader(site), items: site.items.map((i) => keptItem(i)) };
    const strip = (src: ParsedSource) => src.posts.map((p) => [p.title, p.body, p.notes]);
    expect(strip(await read(kept))).toEqual(strip(await read(site)));
  });

  it('reads the same events from a compressed database backup', async () => {
    const site = readWxr(EXPORT, 'export.xml');
    const file = join(scratch, 'site.sql.gz');
    writeFileSync(file, gzipSync(dumpOfSite(site)));
    const dump = await readWordPressDump(file, {}, undefined, undefined, false, ['tribe_events']);
    if (!('posts' in dump)) throw new Error('expected one site');
    const wheel = byTitle(dump, 'Wheel School');
    expect(lines(wheel).slice(0, 3)).toEqual(['**Date:** 27 March 2027, 14:30 to 16:15', '**Cost:** £27.50', '**Venue:** Clay & Co Rooms']);
    expect(lines(byTitle(dump, 'Sundays in Clay'))[0]).toBe('**Canceled.** The studio is closed for repairs. Tickets will be refunded.');
  });
});
