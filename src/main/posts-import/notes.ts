/** What reading a post left out or changed, as the import's report says it. */
import type { LinkValue } from '@shared/types';
import { linkQuery, linkFromTarget, MAX_LINK_QUERY, type RichPages } from '@shared/richtext';
import { MAX_POST_GALLERY_PICTURES, type HtmlReport } from '@shared/html-reader';
import { PAGE_LINK_PREFIX, POST_LINK_PREFIX } from './source';

const count = (n: number, one: string, many: string) => (n === 1 ? `${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${one}` : `${n} ${many}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function reportNotes(r: HtmlReport): string[] {
  const out: string[] = [];
  if (r.scripts) out.push(`Removed ${count(r.scripts, 'script', 'scripts')}.`);
  if (r.embeds.length) {
    const where = [...new Set(r.embeds.filter(Boolean))];
    out.push(
      `Left out ${count(r.embeds.length, 'embedded frame or player', 'embedded frames and players')}${where.length ? ` (${where.slice(0, 3).join(', ')}${where.length > 3 ? '…' : ''})` : ''}.`
    );
  }
  if (r.embedLinks)
    out.push(
      `Kept ${count(r.embedLinks, 'embedded video or post', 'embedded videos and posts')} as a link to ${r.embedLinks === 1 ? 'it' : 'them'}.`
    );
  out.push(...playerNotes(r));
  if (r.forms) out.push(`Left out ${count(r.forms, 'form field or button', 'form fields and buttons')}.`);
  if (r.panels)
    out.push(
      r.panels === 1
        ? 'An accordion title became a heading above its text, which is now always shown: there is no panel to open and close.'
        : `${r.panels} accordion titles became headings, each above its text, which is now always shown: there are no panels to open and close.`
    );
  if (r.tables) out.push(`${cap(count(r.tables, 'table', 'tables'))} too large for a post’s table became plain lines of text.`);
  if (r.tablePictures)
    out.push(
      `${r.tablePictures === 1 ? 'A picture in its tables was' : `${r.tablePictures} pictures in its tables were`} moved out of them: a table holds words alone.`
    );
  if (r.shortcodes.length)
    out.push(`Removed the shortcode${r.shortcodes.length === 1 ? '' : 's'} ${r.shortcodes.map((s) => `[${s}]`).join(', ')}.`);
  if (r.raised)
    out.push(`${cap(count(r.raised, 'superscript or subscript', 'superscripts and subscripts'))} became ordinary text on the line.`);
  if (r.struck)
    out.push(`Kept ${count(r.struck, 'struck-through passage', 'struck-through passages')} as ordinary text, no longer struck through.`);
  if (r.ticked) out.push(`Left out the tick of ${count(r.ticked, 'done task', 'done tasks')}: a check list shows every item alike.`);
  if (r.renumbered)
    out.push(
      `${r.renumbered === 1 ? 'A numbered list' : `${r.renumbered} numbered lists`} lost ${r.renumbered === 1 ? 'its' : 'their'} own numbers: text holds none that count down, are letters or Roman numerals, start below 0, or are beside a picture alone or in a table. Check any words that refer to them.`
    );
  const empty = r.galleries.filter((g) => !g.pictures).length;
  if (empty)
    out.push(
      `Left out ${empty === 1 ? 'a gallery' : `${empty} galleries`}: the export lists no pictures for ${empty === 1 ? 'it' : 'them'}.`
    );
  const short = r.galleries.filter((g) => g.missing);
  if (short.length) {
    // Each picture once, however many of the galleries show it.
    const missing = new Set(short.flatMap((g) => g.lost)).size;
    const { pictures, missing: one } = short[0];
    const what =
      short.length > 1
        ? `${missing === 1 ? 'a picture' : `${missing} pictures`} of ${short.length} galleries (${short.map((g) => `${g.missing} of ${g.pictures}`).join(', ')})`
        : one === pictures
          ? pictures === 1
            ? 'a gallery’s picture'
            : `a gallery’s ${pictures} pictures`
          : `${one} of a gallery’s ${pictures} pictures`;
    out.push(
      `Left out ${what}: the export does not include ${missing === 1 ? 'it' : 'them'}. Export All content to bring pictures’ details along.`
    );
  }
  if (r.galleryOverflow)
    out.push(
      `Left out ${count(r.galleryOverflow, 'gallery picture', 'gallery pictures')} past the first ${MAX_POST_GALLERY_PICTURES}: a post brings at most ${MAX_POST_GALLERY_PICTURES} from its galleries.`
    );
  if (r.footnotes)
    out.push(
      r.footnotes === 1
        ? 'Its footnote is under a Footnotes heading, and its number no longer links to it.'
        : `Its ${r.footnotes} footnotes are a numbered list under a Footnotes heading, and their numbers no longer link to them.`
    );
  if (r.lostFootnotes)
    out.push(
      r.lostFootnotes === 1
        ? 'The text of its footnote was not in the export: its number is left without a note.'
        : `The text of ${r.lostFootnotes} of its footnotes was not in the export: their numbers are left without notes.`
    );
  if (r.inPostLinks)
    out.push(
      `${r.inPostLinks === 1 ? 'A link to a place in the post itself (a note number, say) is plain words now' : `${r.inPostLinks} links to places in the post itself (its note numbers, say) are plain words now`}: an imported post can’t link within itself.`
    );
  if (r.droppedLinks) out.push(`Kept the words of ${count(r.droppedLinks, 'link', 'links')} whose address could not be kept.`);
  return out;
}

/** The most links of one post named one by one; the rest are counted. */
const NAMED_LINKS = 20;
const shownHref = (href: string) => (href.length > 200 ? `${href.slice(0, 200)}…` : href);

/** The links of one post that lose part of their address, each named once as the post wrote it. */
export function linkNotes() {
  // By the whole address, so two that read alike once shortened stay two.
  const found = new Map<string, Set<string>>();
  return {
    add(href: string, what: string): void {
      let said = found.get(href);
      if (!said) found.set(href, (said = new Set()));
      said.add(what);
    },
    list(): string[] {
      const out = [...found]
        .slice(0, NAMED_LINKS)
        .flatMap(([href, said]) => [...said].map((what) => `The link “${shownHref(href)}” ${what}`));
      const rest = found.size - NAMED_LINKS;
      if (rest > 0) out.push(`${rest} more ${rest === 1 ? 'link also needs' : 'links also need'} checking.`);
      return out;
    }
  };
}
export type LinkNotes = ReturnType<typeof linkNotes>;

/** What became of a link whose address could not be kept: its words are left, or the picture it was around (#5976). */
export const lostFrom = (picture: boolean) => (picture ? 'was taken off its picture' : 'was left as plain words');

/** An address's query ("?…") and section ("#…"), each empty when it has none or only the mark. */
export function splitHref(href: string): { path: string; query: string; section: string } {
  const hash = href.indexOf('#');
  const before = hash < 0 ? href : href.slice(0, hash);
  const section = hash < 0 ? '' : href.slice(hash);
  const at = before.indexOf('?');
  const query = at < 0 ? '' : before.slice(at);
  return { path: at < 0 ? before : before.slice(0, at), query: query.length > 1 ? query : '', section: section.length > 1 ? section : '' };
}

/** A link to the imported post `post`: its query goes with it, and what it can't carry is named. */
export function postLink(post: string, href: string, query: string, section: string, newTab: boolean, notes: LinkNotes): LinkValue {
  return entryLink(`${POST_LINK_PREFIX}${post}`, href, query, section, newTab, notes);
}

/** A link to the entry `target` (an imported post's, or one already in the project), as postLink makes one. */
export function entryLink(target: string, href: string, query: string, section: string, newTab: boolean, notes: LinkNotes): LinkValue {
  let kept = linkQuery(query);
  if (kept.length > MAX_LINK_QUERY) {
    kept = '';
    notes.add(href, 'goes to its post without its query, which is too long to keep.');
  }
  if (section) notes.add(href, `opens its post at the top: an imported post has no section “${shownHref(section)}” to go to.`);
  return { type: 'entry', target, ...(kept ? { query: kept } : {}), ...(newTab ? { newTab: true } : {}) };
}

/**
 * The query a link to a page keeps (#6136, #6257): as an entry link keeps it, within the most one holds, wherever the link
 * is. A link to a collection's index (`keeps` false) keeps none. What it can't keep is named.
 */
function pageQuery(href: string, query: string, keeps: boolean, notes: LinkNotes): { query?: string } {
  if (!query) return {};
  const kept = keeps ? linkQuery(query) : '';
  if (kept && kept.length <= MAX_LINK_QUERY) return { query: kept };
  notes.add(
    href,
    keeps
      ? 'goes to its page without its query, which is too long to keep.'
      : `goes to its listing without “${shownHref(query)}”: a link to a listing keeps no query.`
  );
  return {};
}

/**
 * A link to a section of a page the import brings (#5967), as its text was read: its section is kept as its `anchor`
 * until the import knows the sections that page is given, `href` being the address the text wrote. settledSection
 * makes it a link like any other.
 */
export type SectionLink = LinkValue & { href?: string };

/** The section IDs a link to a page's section can name: as an anchor's. */
const SECTION_ID_RE = /^[A-Za-z][\w-]*$/;

/** What a link to an imported page that names a section it has no section for is told. */
const atTop = (section: string) => `opens its page at the top: an imported page has no section “${shownHref(section)}” to go to.`;

/**
 * A link as it is stored, once the sections of the pages the import brings are known (#5967): one to an imported page's
 * section (see SectionLink) keeps it where `sections`, that page's, has it, and otherwise opens the page at the top,
 * which is named. Any other link is as it was.
 */
export function settledSection(link: LinkValue, sections: ReadonlySet<string> | undefined, notes: LinkNotes): LinkValue {
  if (!Object.hasOwn(link, 'href')) return link;
  const { href, anchor, ...rest } = link as SectionLink;
  if (anchor && sections?.has(anchor)) return { ...rest, anchor };
  notes.add(href!, atTop(`#${anchor ?? ''}`));
  return rest;
}

/**
 * A link to the imported page `page` (#1847), its query kept (see pageQuery). Its sections are not
 * known until the page is planned: with `later`, one named by an ID is kept for then (see SectionLink), and otherwise
 * the link opens the page at the top. What it can't carry is named.
 */
export function importedPageLink(
  page: string,
  href: string,
  query: string,
  section: string,
  newTab: boolean,
  notes: LinkNotes,
  later = false
): LinkValue {
  const kept = pageQuery(href, query, true, notes);
  const link: LinkValue = { type: 'page', target: `${PAGE_LINK_PREFIX}${page}`, ...kept, ...(newTab ? { newTab: true } : {}) };
  // As a browser reads it: `#%70laces` goes to `places`.
  let id = section.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // Read as written.
  }
  if (later && SECTION_ID_RE.test(id)) return { ...link, anchor: id, href } as SectionLink;
  if (section) notes.add(href, atTop(section));
  return link;
}

/**
 * A link to the project's page at `path`, or null when none has that address. It keeps a section ID and its query
 * (see pageQuery); what it can't carry is named.
 */
export function pageLink(
  path: string,
  href: string,
  query: string,
  section: string,
  pages: RichPages,
  newTab: boolean,
  notes: LinkNotes
): LinkValue | null {
  const whole = linkFromTarget(`${path}${section}`, pages, newTab);
  const page = whole ?? (section ? linkFromTarget(path, pages, newTab) : null);
  if (!page) return null;
  const kept = pageQuery(href, query, page.type === 'page', notes);
  if (section && !whole) notes.add(href, `opens its page at the top: “${shownHref(section)}” is not a section ID.`);
  return { ...page, ...kept };
}

/**
 * Where a link to a file the import could not add goes (#3876): to its old address, `old`, with the query and the place
 * its own address named there (#6192), and in a tab of its own when it opened one; or nowhere, its words alone.
 */
export function fileFallback(l: LinkValue, old: string | undefined): LinkValue {
  if (!old) return { type: 'none', target: '' };
  const bare = !/[?#]/.test(old);
  const at = bare ? `${old}${l.query ?? ''}${l.fragment ? `#${l.fragment}` : ''}` : old;
  return { type: 'url', target: at, ...(l.newTab ? { newTab: true } : {}) };
}

/**
 * What became of a WordPress post's audio and video players (#6193): imported text holds none, only links to download
 * their files where it keeps them (#3876), which play nothing in place and show no poster or captions, so the review
 * names the post or page as one to check, and each text track a player alone offered, which nothing else names.
 */
function playerNotes(r: HtmlReport): string[] {
  const out: string[] = [];
  const { audio, video, posters } = r.players;
  if (audio + video) {
    const what = [audio ? count(audio, 'audio player', 'audio players') : '', video ? count(video, 'video player', 'video players') : '']
      .filter(Boolean)
      .join(' and ');
    const many = audio + video > 1;
    const poster = posters ? `, and ${posters === 1 ? 'a video’s poster is' : `${posters} videos’ posters are`} left out` : '';
    out.push(
      `${cap(what)} no longer ${many ? 'play' : 'plays'} in place: imported text holds no player, only links to download ${many ? 'their' : 'its'} files where it keeps them${poster}.`
    );
  }
  if (r.tracks.length) {
    const one = r.tracks.length === 1;
    const names = trackLabels(r.tracks);
    const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
    out.push(
      `Left out ${one ? 'a text track' : `${r.tracks.length} text tracks`} of its media (${shown}): a download link shows no captions or subtitles. Put ${one ? 'its' : 'their'} words in the text if visitors need them.`
    );
  }
  return out;
}

/**
 * Each track's file name, or, where two tracks share one (`en/captions.vtt`, `fr/captions.vtt`), as much of the path to
 * it as tells them apart. Only the path is shown: never the site's address, nor a name and password written in it.
 */
function trackLabels(srcs: string[]): string[] {
  const parts = srcs.map((src) =>
    src
      .replace(/[\t\n\r]/g, '')
      .split(/[?#]/)[0]
      .replace(/\\/g, '/')
      // As a browser reads one: its authority follows the scheme however many slashes come between (`https:///a:b@host`).
      .replace(/^[a-z][a-z0-9+.-]*:\/*[^/]*/i, '')
      .replace(/^\/\/+[^/]*/, '')
      .split('/')
      .filter(Boolean)
      // The last few folders tell any two apart that a reader could: deeper ones only cost time.
      .slice(-8)
      .map((seg) => {
        const end = seg.slice(-300);
        try {
          return decodeURIComponent(end);
        } catch {
          return end;
        }
      })
  );
  const label = (p: string[], n: number) => p.slice(-n).join('/').slice(-200) || 'file';
  return parts.map((p) => {
    for (let n = 1; n < p.length; n++) {
      const mine = label(p, n);
      if (parts.every((q) => q === p || label(q, n) !== mine)) return mine;
    }
    return label(p, p.length);
  });
}
