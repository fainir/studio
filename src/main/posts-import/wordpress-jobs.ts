/**
 * What WP Job Manager keeps of a job listing apart from its text (#6215): whether the position was filled, who is
 * hiring, where, what it pays and how to apply. The old site shows all of it on the listing's page, and a filled one
 * keeps its page but says the position has been filled, with no way to apply. An imported post has only its text, so
 * the reader writes these at the top of it, keeps a filled listing a draft until the author chooses, and its notes ask
 * the author to check them.
 */
import type { RichText } from '@shared/types';
import type { RichSpan } from '@shared/richtext';
import { linkFromTarget } from '@shared/richtext';
import { htmlToPlain } from '@shared/html-reader';
import type { PostMeta } from './wordpress-meta';

/** WP Job Manager's post type for a job listing. */
export const JOB_TYPE = 'job_listing';

/** The meta keys of a job listing the reader reads: a dump and a review keep them (wordpress-dump.ts, keptItem). */
export const JOB_META_KEYS: readonly string[] = [
  '_filled',
  '_company_name',
  '_job_location',
  '_remote_position',
  '_job_salary',
  '_job_salary_currency',
  '_job_salary_unit',
  '_application'
];

/** The longest fact written. */
const FACT_CHARS = 200;

/** A meta value as plain text on one line, at most `max` characters, marked where it was cut: empty when it has none. */
function plain(meta: PostMeta, key: string, max = FACT_CHARS): string {
  const value = meta.get(key)?.trim() ?? '';
  if (!value) return '';
  const text = htmlToPlain(value.slice(0, max * 4))
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Whether a checkbox of the plugin's is checked. It saves one as 1 and an unchecked one as 0, so only 1 is checked:
 * the key being there, or empty, says nothing.
 */
const checked = (meta: PostMeta, key: string) => meta.get(key)?.trim() === '1';

/** Whether a job listing's position was filled on the old site. */
export const jobFilled = (type: string, meta: PostMeta): boolean => type === JOB_TYPE && checked(meta, '_filled');

/**
 * Why a job listing published on the old site stays a draft (#6215): a filled position's page still says so, but the
 * plugin lists only open ones, and an entry here is listed wherever its collection is, in its index and its feed, as
 * if it were open, so it waits until the author chooses.
 */
export const jobHeldReason = (type: string, meta: PostMeta): string | undefined =>
  jobFilled(type, meta) ? 'its position was filled' : undefined;

/** The pay periods the plugin offers, as a salary is said per one. */
const UNITS: Record<string, string> = { YEAR: 'year', MONTH: 'month', WEEK: 'week', DAY: 'day', HOUR: 'hour' };

/** What it pays as the old site wrote it: the amount, its currency and what it is paid per, as far as it says. */
function salaryOf(meta: PostMeta): string {
  const salary = plain(meta, '_job_salary');
  if (!salary) return '';
  const currency = plain(meta, '_job_salary_currency', 10);
  const unitKey = meta.get('_job_salary_unit')?.trim().toUpperCase() ?? '';
  const unit = Object.hasOwn(UNITS, unitKey) ? UNITS[unitKey] : '';
  return `${salary}${currency && !salary.includes(currency) ? ` ${currency}` : ''}${unit ? ` per ${unit}` : ''}`;
}

/** Where the job is: its location, and that it can be done remotely when the listing says so. */
function locationOf(meta: PostMeta): string {
  const location = plain(meta, '_job_location');
  const remote = checked(meta, '_remote_position');
  return location ? `${location}${remote ? ' (remote)' : ''}` : remote ? 'Remote' : '';
}

/** Whether `host` is the host of `origin`, whatever its scheme, with or without `www.` and a closing dot. */
function sameHost(host: string, origin: string): boolean {
  const bare = (h: string) =>
    h
      .toLowerCase()
      .replace(/\.$/, '')
      .replace(/^www\./, '');
  try {
    return bare(host) === bare(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** The longest application address named in a note. */
const NOTED_CHARS = 300;

/**
 * How to apply, as the plugin takes it: an email address or a web address, the latter without its scheme read as the
 * plugin reads it, with `http://`. Only a web address on another site is written, as a link: an email address may be
 * one the old page kept private behind an application form, a page of the old site's own is not at that address once
 * the site moves, and an address that can't be read is no link, so each is named in a note for the author instead.
 * Null when it has none.
 */
function applicationOf(
  meta: PostMeta,
  siteOrigin: string | undefined
): { fact: { text: string; link: NonNullable<RichSpan['link']> } } | { note: string } | null {
  const value = meta.get('_application')?.trim() ?? '';
  if (!value) return null;
  const shown = value.length > NOTED_CHARS ? `${value.slice(0, NOTED_CHARS - 1)}…` : value;
  const unread = {
    note: `Applications went to “${shown}” on the old site, which can’t be read as an email or web address: say how to apply in its text before the site goes live.`
  };
  if (value.length > FACT_CHARS * 4 || /\s/.test(value)) return unread;
  const email = value.replace(/^mailto:/i, '');
  if (/^[^:/@]+@[^@]+$/.test(email))
    return linkFromTarget(`mailto:${email}`, {})
      ? {
          note: `Applications went to ${email} on the old site. It is left out of its text, as the old page may have kept it private behind an application form: add it if the page showed it.`
        }
      : unread;
  // A scheme is followed by `//`: `careers.example:8443/apply` is a host and its port.
  const address = /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `http://${value}`;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return unread;
  }
  // A host by its name has a dot in it, and one by its IPv6 address is in brackets.
  if (!/^https?:$/.test(url.protocol) || !(url.hostname.includes('.') || url.hostname.startsWith('['))) return unread;
  if (siteOrigin && sameHost(url.hostname, siteOrigin))
    return { note: `Applications went to ${address} on the old site: link its text to that page here before the site goes live.` };
  const link = linkFromTarget(address, {});
  return link?.type === 'url' ? { fact: { text: address, link } } : unread;
}

/** Facts joined in words: `a`, `a and b`, `a, b and c`. */
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/**
 * What a job listing of WP Job Manager says beside its text (#6215): the blocks that go before its text (that the
 * position was filled, then who is hiring, where, what it pays and how to apply while it is open) and the notes that
 * ask the author to check them. With `inText` false (its text could not be read, so it has none), the notes say what
 * the blocks would have, for the author to add. `siteOrigin` is the old site's, whose own pages are not linked to by
 * their old address. Null for an item that is no job listing, or one that says none of these.
 */
export function jobDetails(
  type: string,
  meta: PostMeta,
  siteOrigin: string | undefined,
  inText = true
): { blocks: RichText; notes: string[] } | null {
  if (type !== JOB_TYPE) return null;
  const blocks: RichText = [];
  const notes: string[] = [];
  const filled = jobFilled(type, meta);
  if (filled) {
    blocks.push({ type: 'p', spans: [{ text: 'This position has been filled.', strong: true }] });
    notes.push(
      inText
        ? 'Its position was filled on the old site, which kept its page but no longer took applications. It stays a draft, out of the index and the feed, and its text now opens with that notice: publish it only if its page should stay, and check any application links in its text.'
        : 'Its position was filled on the old site, which kept its page but no longer took applications, but its text could not be read, so nothing here says so: add the notice, or keep the post a draft, before the site goes live.'
    );
  }
  /** What is written of who, where, what and how, by what the notes call it, with its label and words. */
  const facts: Array<{ said: string; label: string; text: string; link?: RichSpan['link'] }> = [];
  const company = plain(meta, '_company_name');
  if (company) facts.push({ said: 'employer', label: 'Employer', text: company });
  const location = locationOf(meta);
  if (location) facts.push({ said: 'location', label: 'Location', text: location });
  const salary = salaryOf(meta);
  if (salary) facts.push({ said: 'salary', label: 'Salary', text: salary });
  // A filled position takes no applications, so its page offers none.
  const apply = filled ? null : applicationOf(meta, siteOrigin);
  if (apply && 'fact' in apply) facts.push({ said: 'how to apply', label: 'Apply', ...apply.fact });
  for (const { label, text, link } of facts)
    blocks.push({
      type: 'p',
      spans: [{ text: `${label}:`, strong: true }, ...(link ? [{ text: ' ' }, { text, link }] : [{ text: ` ${text}` }])]
    });
  if (facts.length) {
    const what = listed(facts.map((f) => f.said));
    const many = facts.length > 1;
    notes.push(
      inText
        ? `Its job’s ${what} ${many ? 'are' : 'is'} written at the top of its text, as the old site showed ${many ? 'them' : 'it'}: check ${many ? 'them' : 'it'} before the site goes live.`
        : `Its job’s ${what} could not be written, since its text could not be read. ${facts.map((f) => `${f.label}: ${f.text}.`).join(' ')}`
    );
  }
  if (apply && 'note' in apply) notes.push(apply.note);
  return blocks.length || notes.length ? { blocks, notes } : null;
}
