/**
 * WordPress's date archives (#6288): the lists of a day's, a month's or a year's posts it serves at `/2026/03/01/`,
 * `/2018/01/` and `/2024/`. An import keeps those its posts and pages link to as terms of a Dates grouping, filed on the
 * posts of that day, month or year, so each has an archive here and its old address goes there.
 */
import { isCalendarDate } from '@shared/dates';

/** The key the Dates grouping is filled from, as a WordPress taxonomy's would be: a site's own of that key keeps it. */
export const DATE_TAXONOMY = 'date';

/** What a new Dates grouping is called. */
export const DATE_GROUPING_LABEL = 'Dates';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

function decoded(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * The folder under the site's installation WordPress serves its date archives from, as WP_Rewrite's
 * get_date_permastruct makes it from permalink structure `structure`: the structure's front (`blog` of
 * `/blog/%postname%/`, `index.php` of `/index.php/%postname%/`), `date` after it when the post's ID is among the first
 * three tags, or "" for the installation itself. Null when the structure puts the day or month first, which the import
 * doesn't read, or for a front no address can spell.
 */
export function dateArchiveFolder(structure: string): string | null {
  // WordPress takes the first of its orders the structure holds, and year, month and day when it holds none.
  if (!structure.includes('%year%/%monthnum%/%day%') && /%day%\/%monthnum%\/%year%|%monthnum%\/%day%\/%year%/.test(structure))
    return null;
  const at = structure.indexOf('%');
  const front = at < 0 ? '' : structure.slice(0, at);
  const moved = (structure.match(/%.+?%/g) ?? []).slice(0, 3).includes('%post_id%');
  const parts = `${front}${moved ? 'date/' : ''}`.split('/').filter(Boolean).map(decoded);
  return parts.every((p) => !p.includes('/') && p !== '.' && p !== '..') ? parts.join('/') : null;
}

/**
 * The day, month or year a date archive's address names (`2026-03-01`, `2018-01`, `2024`), from its path under the
 * site's installation without its slashes at either end (`2026/03/01`, `date/2018/1`), in date folder `folder`
 * (dateArchiveFolder); null for any other address, a later page of an archive among them.
 */
export function dateArchiveAt(path: string, folder: string): string | null {
  const rest = folder ? (path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null) : path;
  const m = rest === null ? null : /^(\d{4})(?:\/(\d{1,2})(?:\/(\d{1,2}))?)?$/.exec(rest);
  if (!m || m[1] === '0000') return null;
  const [, year, month, day] = m;
  if (!month) return year;
  const mm = month.padStart(2, '0');
  if (Number(mm) < 1 || Number(mm) > 12) return null;
  if (!day) return `${year}-${mm}`;
  const date = `${year}-${mm}-${day.padStart(2, '0')}`;
  return isCalendarDate(date) ? date : null;
}

/** A date archive's term's name, from what dateArchiveAt gives: `1 March 2026`, `January 2018`, `2024`. */
export function dateArchiveLabel(date: string): string {
  const [year, month, day] = date.split('-');
  if (!month) return year;
  const name = MONTHS[Number(month) - 1];
  return day ? `${Number(day)} ${name} ${year}` : `${name} ${year}`;
}

/** The day, month and year of post date `date` (YYYY-MM-DD), the most particular first: the archives that listed it. */
export function dateArchivesOf(date: string): string[] {
  return [date, date.slice(0, 7), date.slice(0, 4)];
}
