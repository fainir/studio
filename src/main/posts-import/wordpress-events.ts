/**
 * What The Events Calendar keeps of an event apart from its text (#6155): whether it was canceled or postponed and why,
 * when it is, what it costs and where. The old site shows all of it on the event's page; an imported post has only its
 * text, so the reader writes these at the top of it, and its notes ask the author to check them.
 */
import type { RichText } from '@shared/types';
import type { RichSpan } from '@shared/richtext';
import { isCalendarDate } from '@shared/dates';
import { htmlToPlain } from '@shared/html-reader';
import type { PostMeta } from './wordpress-meta';
import { dateFormatter, writeDay } from './wordpress-seo';

/** The Events Calendar's post type for an event. */
export const EVENT_TYPE = 'tribe_events';
/** Its post type for a venue, which an event names by ID. */
export const VENUE_TYPE = 'tribe_venue';

/** The meta keys of an event the reader reads: a dump and a review keep them (wordpress-dump.ts, keptItem). */
export const EVENT_META_KEYS: readonly string[] = [
  '_tribe_events_status',
  '_tribe_events_status_reason',
  '_EventStartDate',
  '_EventEndDate',
  '_EventAllDay',
  '_EventCost',
  '_EventCurrencySymbol',
  '_EventCurrencyPosition',
  '_EventVenueID'
];

/** The statuses that change what an event's page says of it, as the old site's notice names them. */
const STATUSES: Record<string, { label: string; said: string }> = {
  canceled: { label: 'Canceled.', said: 'canceled' },
  postponed: { label: 'Postponed.', said: 'postponed' },
  moved_online: { label: 'Moved online.', said: 'moved online' }
};

/** The longest reason, cost and venue name written. */
const REASON_CHARS = 1000;
const FACT_CHARS = 200;

/** A meta value as plain text on one line, at most `max` characters, marked where it was cut: empty when it has none. */
function plain(meta: PostMeta, key: string, max: number): string {
  const value = meta.get(key)?.trim() ?? '';
  if (!value) return '';
  const text = htmlToPlain(value.slice(0, max * 4))
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A time of an event: its day, its minutes, and its whole time to the second, which orders it. */
type Moment = { day: string; time: string; at: string };

/** An event's local time as the plugin keeps it (`2027-03-27 14:30:00`): its day and minutes, or null when it is none. */
function moment(value: string | undefined): Moment | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value?.trim() ?? '');
  return m && isCalendarDate(m[1]) ? { day: m[1], time: `${m[2]}:${m[3]}`, at: `${m[1]} ${m[2]}:${m[3]}:${m[4] ?? '00'}` } : null;
}

/** The day before `day`. */
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** When an event is, in the site's `language`: its day, or days, and its times unless it lasts all day. */
function when(start: Moment, until: Moment | null, allDay: boolean, language: string): string {
  const day = (d: string) => writeDay(d, language, undefined) ?? d;
  const clock = dateFormatter(language, { hour: 'numeric', minute: '2-digit' });
  const time = (t: string) => clock.format(new Date(`1970-01-01T${t}:00Z`));
  if (allDay) {
    // An all-day event runs from the site's end of day to the minute before the next one: midnight to 23:59, or 02:00
    // to 01:59 the day after under a 02:00 cutoff, which shows as ending the day before.
    const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const cutoff = !!until && start.time !== '00:00' && minutes(until.time) === minutes(start.time) - 1;
    const last = until ? (cutoff ? dayBefore(until.day) : until.day) : start.day;
    return last > start.day ? `${day(start.day)} to ${day(last)}` : `${day(start.day)}, all day`;
  }
  if (!until) return `${day(start.day)}, ${time(start.time)}`;
  if (until.day === start.day) return `${day(start.day)}, ${time(start.time)} to ${time(until.time)}`;
  return `${day(start.day)}, ${time(start.time)} to ${day(until.day)}, ${time(until.time)}`;
}

/** Its cost as the old site wrote it: a number with its currency's symbol where the plugin puts it, and 0 as Free. */
function costOf(meta: PostMeta): string {
  const cost = plain(meta, '_EventCost', FACT_CHARS);
  if (!cost) return '';
  if (/^0+(\.0+)?$/.test(cost)) return 'Free';
  const symbol = plain(meta, '_EventCurrencySymbol', 10);
  if (!symbol || !/^\d/.test(cost)) return cost;
  return meta.get('_EventCurrencyPosition')?.trim() === 'suffix' ? `${cost}${symbol}` : `${symbol}${cost}`;
}

/** Facts joined in words: `a`, `a and b`, `a, b and c`. */
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/**
 * What an event of The Events Calendar says beside its text (#6155): the blocks that go before its text (its status
 * and why, then when, what it costs and where) and the notes that ask the author to check them. `venues` are the
 * export's venues' names, by ID. With `inText` false (its text could not be read, so it has none), the notes say what
 * the blocks would have, for the author to add. Null for an item that is no event, or an event that says none of these.
 */
export function eventDetails(
  type: string,
  meta: PostMeta,
  venues: ReadonlyMap<string, string>,
  language: string,
  inText = true
): { blocks: RichText; notes: string[] } | null {
  if (type !== EVENT_TYPE) return null;
  const blocks: RichText = [];
  const notes: string[] = [];
  const statusKey = meta.get('_tribe_events_status')?.trim() ?? '';
  const status = Object.hasOwn(STATUSES, statusKey) ? STATUSES[statusKey] : undefined;
  const reason = status ? plain(meta, '_tribe_events_status_reason', REASON_CHARS) : '';
  if (status) {
    const spans: RichSpan[] = [{ text: status.label, strong: true }];
    if (reason) spans.push({ text: ` ${reason}` });
    blocks.push({ type: 'p', spans });
    notes.push(
      inText
        ? `Its event was ${status.said} on the old site. Its text now opens with that notice${reason ? ' and the reason the old site gave' : ''}: check what it says, and any booking or ticket links in it.`
        : `Its event was ${status.said} on the old site, but its text could not be read, so nothing here says so: add the notice before publishing it${reason ? `, with the reason the old site gave: “${reason}”` : '.'}`
    );
  }
  /** What is written of when, what and where, by what the notes call it, with its label and words. */
  const facts: Array<{ said: string; label: string; text: string }> = [];
  const startRaw = meta.get('_EventStartDate')?.trim() ?? '';
  const start = moment(startRaw);
  if (start) {
    const allDay = /^(yes|1|true)$/i.test(meta.get('_EventAllDay')?.trim() ?? '');
    const endRaw = meta.get('_EventEndDate')?.trim() ?? '';
    const end = moment(endRaw);
    // An end before its start says nothing of when it ends.
    const until = end && end.at > start.at ? end : null;
    if (endRaw && !until)
      notes.push(`Its event’s end (“${endRaw.slice(0, 40)}”) can’t be read or is before its start, so only its start is given.`);
    facts.push({
      said: allDay ? 'date' : 'date and time',
      label: status ? 'Original date' : 'Date',
      text: when(start, until, allDay, language)
    });
  } else if (startRaw)
    notes.push(`Its event’s date (“${startRaw.slice(0, 40)}”) could not be read, so nothing here says when the event is.`);
  const cost = costOf(meta);
  if (cost) facts.push({ said: 'cost', label: 'Cost', text: cost });
  const venueId = meta.get('_EventVenueID')?.trim() ?? '';
  const venue = /^[1-9]\d{0,19}$/.test(venueId) ? venues.get(venueId) : undefined;
  if (venue) facts.push({ said: 'venue', label: 'Venue', text: venue });
  else if (/^[1-9]\d{0,19}$/.test(venueId)) notes.push('Its event’s venue is not in the export, so nothing here names it.');
  for (const { label, text } of facts) blocks.push({ type: 'p', spans: [{ text: `${label}:`, strong: true }, { text: ` ${text}` }] });
  if (facts.length) {
    const what = listed(facts.map((f) => f.said));
    const many = facts.length > 1 || facts[0].said === 'date and time';
    notes.push(
      inText
        ? `Its event’s ${what} ${many ? 'are' : 'is'} written at the top of its text, as the old site showed ${many ? 'them' : 'it'}: check ${many ? 'them' : 'it'} before the site goes live. The date it was published is when it was posted, not when the event is.`
        : `Its event’s ${what} could not be written, since its text could not be read. ${facts.map((f) => `${f.label}: ${f.text}.`).join(' ')}`
    );
  }
  return blocks.length || notes.length ? { blocks, notes } : null;
}

/** The name of a venue of The Events Calendar, as an event's page shows it: empty for any other item. */
export function venueName(type: string, title: string): string {
  return type === VENUE_TYPE
    ? htmlToPlain(title.slice(0, FACT_CHARS * 4))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, FACT_CHARS)
    : '';
}
