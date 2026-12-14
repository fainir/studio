/**
 * Reading a web page's browser title (its `<title>`): which part of it names the site and which the page, as a website
 * folder starts a project (website-start.ts) and as its pages are planned into one (posts-import/plan.ts).
 */

/** What a home page's title calls the page itself, beside the site's name: never part of that name. */
const HOME_WORDS = String.raw`(?:home(?:\s*page)?|front\s*page|main\s*page|index|welcome)`;
/** Those a title starts with before the site's name (`Index: Architecture Studio` names its studio Index). */
const HOME_FIRST = String.raw`(?:home(?:\s*page)?|front\s*page|main\s*page|welcome)`;
/** The most of a title read for the page's own word: past a name's length, and short enough that no title stalls the match. */
const TITLE_READ = 400;
/**
 * What a title puts between the site's name and the page's: a bar, a colon, a dot or a chevron, or a dash of any length
 * or a slash with a space on the name's side (a dash inside a name, as in `Smart-Home`, joins words of the name).
 */
const MARKS = String.raw`[|:\u00b7\u2022\u00bb\u203a]`;
const DASHES = String.raw`[-\u2010-\u2015~/]`;
const HOME_AFTER = new RegExp(String.raw`(?:\s*${MARKS}|\s+${DASHES})+\s*${HOME_WORDS}\s*$`, 'i');
const HOME_BEFORE = new RegExp(String.raw`^\s*${HOME_FIRST}(?:\s*${MARKS}|\s*${DASHES}(?=\s))+\s*`, 'i');

/**
 * The site's name in a home page's title (#5311): the title without what it says of the page itself, at its end
 * (`Northwind Plumbing - Home`, `Northwind | Home page`) or its start (`Home | Northwind`), so the name doesn't carry the
 * page's own word into every page title. A title that is nothing but such a word stays as it is.
 */
export function siteNameOfTitle(whole: string): string {
  const title = [...whole].slice(0, TITLE_READ).join('');
  const name = title.replace(HOME_AFTER, '').trim();
  if (name && name !== title) return name;
  return title.replace(HOME_BEFORE, '').trim() || title;
}

/** What parts a title from the site's name after it, and before it: a mark (or several the same), or a dash or slash with a space each side. */
const SITE_AFTER = new RegExp(String.raw`(?:\s*(${MARKS})\1*|\s+${DASHES}(?=\s))\s*$`);
const SITE_BEFORE = new RegExp(String.raw`^(?:\s*(${MARKS})\1*|\s+${DASHES}(?=\s))\s*`);

const oneSpaced = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
/** Text as titles are compared: case and spacing aside. */
const folded = (s: string) => oneSpaced(s).toLowerCase();
/** Whether two titles say the same, case and spacing aside. */
export const sameTitle = (a: string, b: string) => folded(a) === folded(b);

/**
 * A page's title without the site's name at its end (`Plan a visit | Bridge Pottery`) or its start (#5977). Only that
 * very name goes, whole and parted from the rest by a mark: `Salt | Pepper` on another site stays as it is, and so does
 * a title that is the name alone.
 */
export function withoutSiteName(whole: string, siteName: string): string {
  const title = oneSpaced(whole);
  const name = oneSpaced(siteName);
  if (!name || title.length <= name.length) return title;
  if (sameTitle(title.slice(-name.length), name)) {
    const before = title.slice(0, -name.length);
    const rest = before.replace(SITE_AFTER, '').trim();
    if (rest && SITE_AFTER.test(before)) return rest;
  }
  if (sameTitle(title.slice(0, name.length), name)) {
    const after = title.slice(name.length);
    const rest = after.replace(SITE_BEFORE, '').trim();
    if (rest && SITE_BEFORE.test(after)) return rest;
  }
  return title;
}

/** Whether `title` says the site's name anywhere in it, as words of their own. */
export function saysSiteName(title: string, siteName: string): boolean {
  const name = folded(siteName);
  if (!name) return false;
  const text = folded(title);
  const word = /[\p{L}\p{N}\p{M}]/u;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1))
    if (!word.test(text[at - 1] ?? '') && !word.test(text[at + name.length] ?? '')) return true;
  return false;
}
