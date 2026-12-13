/**
 * Making a source's recorded replies safe to commit to this public repository (#5607): what the recorder (recorder.ts)
 * writes, and what every committed set of replies is checked for (tests/unit/import-corpus-replay.test.ts).
 *
 * - **No secrets.** Each secret the source signs in with, in every form text carries it (as written, escaped as JSON
 *   writes it, encoded as an address or a form does), is written `${secret:<name>}`, as the replay reads it.
 * - **No personal data.** Each value that is the recording account's own (an email, a user's ID or name, a workspace's
 *   name) is written as a numbered stand-in of the same shape, the same one wherever it is in the recording, so nothing
 *   in the set says what it was.
 * - **No address that expires.** A picture's address signed for a while in its query (S3's, as Notion's uploads are)
 *   loses its signature, one a reply says expires (Notion's `expiry_time`) loses its whole query, and one Airtable signs
 *   in its path becomes a stable stand-in: in the replies that name it and in the request that fetched it alike, so the
 *   replay answers the address the set names with the bytes saved for it.
 * - **Only what a review can read.** A set holds UTF-8 JSON, a feed's UTF-8 XML, and pictures that are placeholders
 *   (small, with no metadata) in place of the ones the source sent (recorder.ts). Anything else is refused.
 *
 * None of this is the guarantee: a test account with made-up content, a key revoked once the set is recorded, and a
 * person reading every file before the first push are (tests/import-corpus/README.md). These checks catch accidents.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { decodeEntities } from '@shared/html-entities';
import { isSensitiveName, MIN_SECRET_LENGTH, secretForms } from '@shared/sources';
import { pathSigned, unsignedText, unsignedUrl } from '../../src/main/sources/protocol';
import { cleanPhoto } from '../../src/main/project/photo-metadata';
import { sniff } from '../../src/main/safe-fetch/body';
import { SYNC_PICTURES } from '../../src/main/sources/fetch-image';

/** Where an address Airtable signs in its path is written: a stable stand-in on a host of its own, never Airtable's. */
const PATH_SIGNED_HOST = 'https://signed-files.example.com';

/** Email addresses, as text holds them. */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const IS_EMAIL = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;
/** The domains whose addresses stand in for anyone's, which a set may hold. */
const STAND_IN_EMAIL = /@(?:[A-Za-z0-9-]+\.)*example\.(?:com|org|net)$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX32 = /^[0-9a-f]{32}$/i;
/** The start of an address Airtable signs in its path, as written in text: to the end of its host and port. */
const PATH_SIGNED_START = /(?:https?:)?\/\/(?:[A-Za-z0-9-]+\.)*airtableusercontent\.com(?::\d+)?/gi;
/** A character reference that ends an address in text (a quote, a bracket): any but an ampersand's. */
const ENDING_REFERENCE = String.raw`&(?:quot|apos|lt|gt|#(?!0*38;)\d+|#x(?!0*26;)[0-9a-f]+);`;
/** The rest of such an address, from there to where an address ends: its path, and its query with it. */
const ADDRESS_REST = new RegExp(String.raw`(?:(?!${ENDING_REFERENCE})[^\s"'<>()[\]{}\`,\\])*`, 'iy');
/** The rest of one written as another address's query value: to where an address ends, or that address's `&` or `#`. */
const QUERY_VALUE_REST = /[^\s"'<>()[\]{}`,\\&#]*/y;

/** What text is in each form it may carry `v` in: as written, escaped as JSON writes it (`\/` too), and encoded. */
function textForms(v: string): string[] {
  return [...new Set([...secretForms(v), JSON.stringify(v).slice(1, -1).replace(/\//g, '\\/')])];
}

/** Each form, and each that holds escapes with them written in lower case as well (`%2b` for `%2B`), as some write them. */
const withLowerEscapes = (forms: readonly string[]) => [
  ...new Set(forms.flatMap((f) => [f, f.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())]))
];

/** Text written over: `from` by `to`, everywhere, or (`word`) only where no letter or digit runs on either side of it. */
type Pair = { from: string; to: string; word?: boolean };

/** Each of `pairs`' `from`, in every form, by the same form of its `to`, the longest first: one inside another is never half written. */
function formPairs(pairs: ReadonlyArray<readonly [string, string]>): Array<[string, string]> {
  const out = new Map<string, string>();
  for (const [from, to] of pairs) {
    const fs = [from, JSON.stringify(from).slice(1, -1), encodeURIComponent(from), new URLSearchParams({ v: from }).toString().slice(2)];
    const ts = [to, JSON.stringify(to).slice(1, -1), encodeURIComponent(to), new URLSearchParams({ v: to }).toString().slice(2)];
    fs.forEach((f, i) => out.has(f) || out.set(f, ts[i]));
    // Escaped as JSON writes it with its slashes escaped too (PHP's json_encode), and as a form writes a space.
    const slashed = (s: string) => JSON.stringify(s).slice(1, -1).replace(/\//g, '\\/');
    if (!out.has(slashed(from))) out.set(slashed(from), slashed(to));
    const plus = (s: string) => encodeURIComponent(s).replace(/%20/g, '+');
    if (!out.has(plus(from))) out.set(plus(from), plus(to));
    // And as a page writes it, its ampersands escaped (`&amp;`, or by number as WordPress and feeds write them): an
    // address in a post's HTML.
    if (from.includes('&'))
      for (const amp of ['&amp;', '&#38;', '&#038;', '&#x26;']) {
        const html = (s: string) => s.replace(/&/g, amp);
        if (!out.has(html(from))) out.set(html(from), html(to));
      }
  }
  return [...out].filter(([f]) => f.length > 0).sort(([a], [b]) => b.length - a.length);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What continues a word: a letter, a mark on one (a combining accent), or a digit. */
const LETTER = /[\p{L}\p{M}\p{N}]/u;

/** The character the run of escapes (`%E2%80%99`) right before `at`, or right after it (`after`), stands for. */
function escapedNeighbour(text: string, at: number, after: boolean): string | undefined {
  const ESCAPE = /^%[0-9A-Fa-f]{2}$/;
  let i = at;
  if (after) while (ESCAPE.test(text.slice(i, i + 3))) i += 3;
  else while (i >= 3 && ESCAPE.test(text.slice(i - 3, i))) i -= 3;
  if (i === at) return undefined;
  const chars = [...readEscapes(after ? text.slice(at, i) : text.slice(i, at))];
  return after ? chars[0] : chars.at(-1);
}

/**
 * Whether `len` characters at `at` are a word of their own: what is beside them on each side, written out or escaped
 * (`%20` a space, `%C3%A9` an `é`, `%CC%81` an accent on the letter before it), continues no word.
 */
function isWordAt(text: string, at: number, len: number): boolean {
  const before = escapedNeighbour(text, at, false) ?? [...text.slice(Math.max(0, at - 2), at)].at(-1);
  const after = escapedNeighbour(text, at + len, true) ?? [...text.slice(at + len, at + len + 2)][0];
  return !(before && LETTER.test(before)) && !(after && LETTER.test(after));
}

/** Every pair, found in one pass: at each place the longest that applies there, and no text written is read again. */
interface Replacer {
  pattern: RegExp | undefined;
  /** Every pair, the longest first. */
  sorted: readonly Pair[];
}

function replacer(pairs: readonly Pair[]): Replacer {
  // The longest first, and of two the same, the one that applies anywhere before the one only as a word.
  const sorted = [...pairs].filter((p) => p.from).sort((a, b) => b.from.length - a.from.length || Number(!!a.word) - Number(!!b.word));
  const froms = [...new Set(sorted.map((p) => p.from))].map(escapeRegExp);
  return { pattern: froms.length ? new RegExp(froms.join('|'), 'g') : undefined, sorted };
}

function replaceAll(text: string, r: Replacer): string {
  if (!r.pattern) return text;
  let out = '';
  let i = 0;
  for (;;) {
    r.pattern.lastIndex = i;
    const m = r.pattern.exec(text);
    if (!m) break;
    const at = m.index;
    // The longest pair that applies here: a name only as a word of its own, so a shorter one may where a longer is not.
    const p = r.sorted.find((q) => text.startsWith(q.from, at) && (!q.word || isWordAt(text, at, q.from.length)));
    out += text.slice(i, at) + (p ? p.to : text[at]);
    i = at + (p ? p.from.length : 1);
  }
  return out + text.slice(i);
}

/**
 * An address that expires, as one that does not: without its query's signature (unsignedUrl), or, signed by Airtable
 * in its path, on PATH_SIGNED_HOST by the digest of its host and path, its file's name kept.
 */
function unexpiring(url: string): string {
  if (pathSigned(url)) {
    const u = new URL(url.startsWith('//') ? `https:${url}` : url);
    // The bare host is the app's own stand-in (PATH_SIGNED_STAND_IN): Airtable serves its files from one beneath it.
    if (u.hostname.toLowerCase() === 'airtableusercontent.com') return url;
    const name = u.pathname.split('/').filter(Boolean).at(-1) ?? 'file';
    const id = createHash('sha256').update(`${u.hostname}${u.pathname}`).digest('hex').slice(0, 16);
    return `${PATH_SIGNED_HOST}/${id}/${name}`;
  }
  return unsignedUrl(url) ?? url;
}

/** What ends an address in text, read back from an Airtable one: a comma too, which a proxy's parameters may hold. */
const OUTER_END = /[\s"'<>()[\]{}`\\]/;
/** A quote or bracket as a page or feed escapes it (`&quot;`), which ends an address as the character itself does. */
const ESCAPED_END = /&(?:quot|apos|lt|gt);$/i;
/**
 * A character reference other than an ampersand's, once those are read (`&nbsp;`, `&copy;`, a double-escaped `&quot;`),
 * or one written without its semicolon (`&nbsp!`), as a page's text may, where no parameter's name goes on (`image_url`):
 * what it stands for (a space, a sign) is not read here.
 */
const OTHER_REFERENCE = /&(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);|&[a-z][a-z0-9]*(?=[^a-z0-9=&;#_.[\]-])/i;
/** How far back an address's query is looked for: a longer one is not read, and the Airtable address is taken whole. */
const QUERY_LOOKBACK = 4096;

/**
 * Whether the address at `at` is written as another address's query value (`https://proxy.example.com/?url=…`): its
 * own `&` and `#` are then that address's, ending the value (#5650), where one standing alone keeps its whole query.
 * The text back to where an address starts (a space, a quote, a bracket) must be one address written whole, which an
 * address's parser reads with a query that holds the value and no fragment, and no character reference but an
 * ampersand's. Anything else (another reference, a proxy on the page's own path, a query longer than it reads back) is
 * taken whole, as before: the replay check then refuses the recording rather than keep it wrong, and a standalone
 * address's query is never cut off and left behind.
 */
function inQueryValue(text: string, at: number): boolean {
  if (text[at - 1] !== '=') return false;
  const from = Math.max(0, at - QUERY_LOOKBACK);
  // A secret's placeholder read as one character, so its braces end nothing.
  const near = text.slice(from, at).replace(/\$\{secret:[^\s{}]*\}/g, 'x');
  let start = near.length;
  while (start > 0 && !OUTER_END.test(near[start - 1])) {
    if (near[start - 1] === ';' && ESCAPED_END.test(near.slice(Math.max(0, start - 6), start))) break;
    start--;
  }
  if (start === 0 && from > 0) return false;
  // Each ampersand as a page or feed writes it (`&amp;`, `&#38;`) read once, as an address's parser in a page would.
  const outer = near.slice(start).replace(/&(?:amp|#0*38|#x0*26);/gi, '&');
  if (!/^(?:https?:)?\/\//i.test(outer) || OTHER_REFERENCE.test(outer)) return false;
  try {
    const u = new URL(outer.startsWith('//') ? `https:${outer}` : outer);
    return u.search.length > 1 && !u.hash && !outer.includes('#');
  } catch {
    return false;
  }
}

/**
 * Each Airtable address in `text` as its own stand-in (unexpiring): to where an address ends, or, written as another
 * address's query value, to that address's next parameter or fragment, which are kept as written and read again.
 */
function unexpiringPaths(text: string): string {
  const find = new RegExp(PATH_SIGNED_START.source, PATH_SIGNED_START.flags);
  let out = '';
  let i = 0;
  for (let m = find.exec(text); m; m = find.exec(text)) {
    const rest = inQueryValue(text, m.index) ? QUERY_VALUE_REST : ADDRESS_REST;
    rest.lastIndex = find.lastIndex;
    const end = find.lastIndex + (rest.exec(text)?.[0].length ?? 0);
    out += text.slice(i, m.index) + unexpiring(text.slice(m.index, end));
    i = find.lastIndex = end;
  }
  return out + text.slice(i);
}

/** `text` with every address in it that expires as one that does not (unexpiring). */
function unexpiringText(text: string): string {
  const query = unsignedText(text, false);
  if (!/airtableusercontent/i.test(query)) return query;
  // Each written out as its own stand-in, then one still encoded (a link's parameter) as the app's stand-in for all.
  return unsignedText(unexpiringPaths(query), true);
}

/** Whether text holds an address that expires: one signed in its query or by Airtable in its path. */
const holdsExpiringAddress = (text: string) => unexpiringText(text) !== text;

/** A JSON text with every `\/` written `/`: the same strings, so an address in it reads as one. */
const unescapeSlashes = (json: string) => json.replace(/(?<!\\)((?:\\\\)*)\\\//g, '$1/');

export interface ScrubOptions {
  /** The secrets the source signed in with, by their names in its settings. */
  secrets: Readonly<Record<string, string>>;
  /** Text written as other text everywhere (the source's own address as the service's stand-in, say), in every form. */
  replace?: ReadonlyArray<readonly [string, string]>;
  /** The recording account's own values (an email, a user ID, a workspace's name), each written as a stand-in of its shape. */
  personal?: readonly string[];
}

/** What scrubs a recording: every value it must not keep, found in all of its replies first (`discover`), then written over. */
export interface Scrubber {
  /** Take what a reply holds that is the recording account's own, or an address it says expires, before anything is written. */
  discover(body: unknown): void;
  /** Take the email addresses a text holds as the recording account's own, unless they are stand-ins. */
  discoverText(text: string): void;
  /** Text with each secret its placeholder, each personal value its stand-in, each `replace` done, and no address that expires. */
  text(t: string): string;
  /** A JSON value with every string and key in it scrubbed as text, and an address a reply says expires without its query. */
  json<T>(v: T): T;
  /**
   * An address as a request asked it, before it is split into its parts: one a reply said expires as it was written
   * there, and a `replace` that starts it written over, a path and all.
   */
  url(u: string): string;
  /** The recording account's own values it found and was given, to check that none is left in a form it missed. */
  personal(): string[];
  /** The addresses replies said expire, as they were sent, to check that no copy is left in a form it missed. */
  expiring(): string[];
}

/** The `n`th stand-in for a value of `value`'s shape: an email for an email, a UUID for a UUID, and so on. */
function standIn(value: string, n: number): string {
  if (IS_EMAIL.test(value)) return `person-${n}@example.com`;
  if (UUID.test(value)) return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  if (HEX32.test(value)) return String(n).padStart(32, '0');
  if (/^https?:\/\//i.test(value)) return `https://people.example.com/${n}`;
  // A number (a WordPress author's ID) as a number, so a reply's field keeps its type.
  if (/^\d+$/.test(value)) return String(900000 + n);
  // No space, nothing an address escapes: a name in a picture's path stands in the same in its request.
  return `Person-${n}`;
}

/** An address that is an origin alone, as an address writes it (its default port left out); undefined when it is not one. */
function originOnly(v: string): string | undefined {
  if (!/^https?:\/\/[^/?#]+\/?$/i.test(v) || !URL.canParse(v)) return undefined;
  return new URL(v).origin;
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Whether a personal value is a name, written as words: one with no shape of its own (an email, an ID, an address). */
const isName = (v: string) => standIn(v, 0).startsWith('Person-');

/** Whether a personal value is a number: written over where a reply holds it as one, or as a whole string, never in text. */
const isNumber = (v: string) => /^\d+$/.test(v);
/**
 * A run of digits as the number JSON reads it, where it can be one: what a reply holding it as a number gives once
 * parsed, rounded where it is too big to hold exactly. None where a leading zero makes it text only.
 */
const asJsonNumber = (v: string) => (isNumber(v) && !/^0\d/.test(v) ? String(Number(v)) : undefined);

/** Each `replace`, and each replaced origin also as an address writes it (`https://x:443` as `https://x`), as a request's origin is read. */
function withOrigins(pairs: ReadonlyArray<readonly [string, string]>): Array<[string, string]> {
  return pairs.flatMap(([from, to]): Array<[string, string]> => {
    const canonical = originOnly(from);
    return canonical && canonical !== from
      ? [
          [from, to],
          [canonical, originOnly(to) ?? to]
        ]
      : [[from, to]];
  });
}

export function scrubber(opts: ScrubOptions): Scrubber {
  const personal = new Map<string, string>();
  /** Addresses a reply says expire, each by its address without its query. */
  const expiring = new Map<string, string>();
  // Each secret in every form it is carried in as its placeholder written plainly, which the replay fills in with a
  // stand-in no address or JSON string needs to escape: an encoded placeholder would never be filled in.
  const secretPairs: Pair[] = Object.entries(opts.secrets)
    .filter(([name, v]) => {
      // Too short to find safely in what a source sends (`739` is in any number): never kept by passing unseen.
      if (typeof v === 'string' && v.length < MIN_SECRET_LENGTH)
        throw new Error(
          `The secret ${name} is shorter than ${MIN_SECRET_LENGTH} characters, too short to find in what the source sends: record with a longer one.`
        );
      return typeof v === 'string';
    })
    .flatMap(([name, v]) => withLowerEscapes(textForms(v)).map((from) => ({ from, to: `\${secret:${name}}` })));
  const replacements = withOrigins(opts.replace ?? []);
  let pairs: Replacer = replacer([]);
  const rebuild = () => {
    const named = [...personal].filter(([v]) => isName(v));
    const rest = [...personal].filter(([v]) => !isName(v) && !isNumber(v));
    pairs = replacer([
      ...secretPairs,
      // An address a reply says expires, wherever else it is written too, as the one it is kept as.
      ...formPairs([...replacements, ...rest, ...expiring]).map(([from, to]) => ({ from, to })),
      // A name stands in only as a word of its own: "Rose" is not part of "Rosemary".
      ...formPairs(named).map(([from, to]) => ({ from, to, word: true }))
    ]);
  };
  const addPersonal = (v: string) => {
    // A name as short as two letters is written over as a word of its own; anything else from four characters.
    if (v.length < (isName(v) || isNumber(v) ? 1 : MIN_SECRET_LENGTH) || personal.has(v)) return;
    if (isName(v) && v.length < 2) return;
    if (IS_EMAIL.test(v) && STAND_IN_EMAIL.test(v)) return;
    personal.set(v, standIn(v, personal.size + 1));
    rebuild();
  };
  for (const v of opts.personal ?? []) addPersonal(v);
  rebuild();

  const text = (t: string) => (isNumber(t) && personal.has(t) ? personal.get(t)! : unexpiringText(replaceAll(expiring.get(t) ?? t, pairs)));
  // Only an address with a path: a bare origin is written over by the text pass on the request's origin, and doing it
  // here too would write a stand-in that starts with it (`https://x` as `https://x.test`) over twice. Each is matched as
  // given and as an address writes it (lower case, no default port), without a trailing slash.
  const below = (opts.replace ?? []).flatMap(([from, to]): Array<[string, string]> => {
    if (originOnly(from) || !URL.canParse(from)) return [];
    const trim = (v: string) => v.replace(/\/+$/, '');
    const given = new URL(from);
    const forms = new Set([trim(from), trim(`${given.origin}${given.pathname}`)]);
    return [...forms].map((f): [string, string] => [f, trim(to)]);
  });
  /**
   * An address with a `replace` written over where it starts it, whole: a source read below its site's root
   * (`http://localhost/blog`) is asked at that address and the paths under it, which the request's origin and path,
   * written over apart, would each leave as they were.
   */
  const leading = (u: string) => {
    for (const [from, to] of below)
      if (u.startsWith(from) && (u.length === from.length || '/?#'.includes(u.charAt(from.length)))) return `${to}${u.slice(from.length)}`;
    return u;
  };
  const url = (u: string) => leading(expiring.get(u) ?? unexpiring(u));
  // A `replace` of one number by another, where a reply holds it as a number (Storyblok's space ID in `spaces/me`): text
  // passes write it over only where it is text. One too big for a number to hold exactly is looked for as JSON rounds it.
  const numbers = new Map(
    (opts.replace ?? [])
      .filter(([from, to]) => asJsonNumber(from) !== undefined && isNumber(to) && Number.isSafeInteger(Number(to)))
      .map(([from, to]) => [asJsonNumber(from)!, Number(to)])
  );
  const json = <T>(v: T): T => {
    const walk = (x: unknown): unknown =>
      typeof x === 'string'
        ? text(x)
        : typeof x === 'number' && personal.has(String(x))
          ? Number(personal.get(String(x)))
          : typeof x === 'number' && numbers.has(String(x))
            ? numbers.get(String(x))
            : Array.isArray(x)
              ? x.map(walk)
              : isPlain(x)
                ? Object.fromEntries(Object.entries(x).map(([k, y]) => [text(k), walk(y)]))
                : x;
    return walk(v) as T;
  };
  const discoverText = (t: string) => {
    for (const m of t.matchAll(EMAIL)) addPersonal(m[0]);
  };
  const discover = (body: unknown) => {
    const walk = (v: unknown) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (!isPlain(v)) return void (typeof v === 'string' && discoverText(v));
      // Notion's users: who made and last edited each page, and any person a property names.
      if (v.object === 'user') {
        for (const k of ['id', 'name', 'avatar_url']) if (typeof v[k] === 'string') addPersonal(v[k]);
        if (isPlain(v.person) && typeof v.person.email === 'string') addPersonal(v.person.email);
      }
      // A file whose address a reply says expires (Notion's uploads): kept without its query, whatever signs it.
      // Its stand-in names neither its host nor its path (Notion's holds the workspace's ID), and signs nothing.
      if (typeof v.url === 'string' && typeof v.expiry_time === 'string' && URL.canParse(v.url) && !v.url.startsWith(PATH_SIGNED_HOST)) {
        const u = new URL(v.url);
        const name = u.pathname.split('/').filter(Boolean).at(-1) ?? 'file';
        const id = createHash('sha256').update(`${u.origin}${u.pathname}`).digest('hex').slice(0, 16);
        expiring.set(v.url, `${PATH_SIGNED_HOST}/${id}/${name}`);
        rebuild();
      }
      // An Airtable attachment, by its own ID: the same stand-in however often Airtable signs its address anew.
      if (typeof v.id === 'string' && /^att[A-Za-z0-9]+$/.test(v.id) && typeof v.url === 'string' && pathSigned(v.url)) {
        const name = typeof v.filename === 'string' && /^[^/?#\s]+$/.test(v.filename) ? v.filename : 'file';
        const files: Array<[string, string]> = [[v.url, `${PATH_SIGNED_HOST}/${v.id}/${encodeURIComponent(name)}`]];
        if (isPlain(v.thumbnails))
          for (const [size, t] of Object.entries(v.thumbnails))
            if (isPlain(t) && typeof t.url === 'string' && pathSigned(t.url))
              files.push([t.url, `${PATH_SIGNED_HOST}/${v.id}/${encodeURIComponent(size)}/${encodeURIComponent(name)}`]);
        for (const [from, to] of files) expiring.set(from, to);
        rebuild();
      }
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'string' && /^(?:email|workspace_name|workspace_id|owner_email)$/i.test(k)) addPersonal(x);
        walk(x);
      }
    };
    walk(body);
  };
  return { discover, discoverText, text, json, url, personal: () => [...personal.keys()], expiring: () => [...expiring.keys()] };
}

/** A body's bytes as UTF-8 text, read strictly: undefined when they are not UTF-8, or start with a byte order mark. */
export function utf8Text(bytes: Buffer): string | undefined {
  try {
    const t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return t.startsWith('\uFEFF') ? undefined : t;
  } catch {
    return undefined;
  }
}

/** What a picture is by its first bytes, any kind: those are no text. */
const PICTURES = new Set(['jpeg', 'png', 'gif', 'webp', 'avif', 'heic']);

/** Whether bytes are a picture's, whatever they were labelled or are named. */
export const isPicture = (bytes: Buffer) => PICTURES.has(sniff(bytes));

/** The most a placeholder picture of a set may weigh: the recorder's are under 300 bytes, too few for a real picture. */
const PLACEHOLDER_MAX_BYTES = 1024;

/** Why a picture's bytes are no placeholder a set may hold (empty when they are one): a sync's kind, small, no metadata. */
export function pictureProblems(bytes: Buffer): string[] {
  const kind = sniff(bytes);
  if (!(SYNC_PICTURES as readonly string[]).includes(kind)) return [`is a ${kind} picture, which a sync never takes`];
  const out: string[] = [];
  if (bytes.length > PLACEHOLDER_MAX_BYTES)
    out.push(
      `is a picture of ${bytes.length} bytes, bigger than a placeholder (${PLACEHOLDER_MAX_BYTES}): pictures are kept as placeholders`
    );
  const clean = cleanPhoto(bytes, { embedded: false });
  if (!clean) out.push('is a picture that cannot be read to check');
  else if (clean.changed || Object.keys(clean.credits).length) out.push('is a picture that holds metadata');
  return out;
}

/** Names of request parameters and headers that carry a credential: in a committed set, only ever a placeholder. */
/**
 * Whether a parameter or header name carries a credential, by the app's own words for one (isSensitiveName: `key`,
 * `token`, `secret`, `session`, `signature`, `jwt`), or a bypass (`x-vercel-protection-bypass`).
 */
const isCredentialName = (name: string) =>
  isSensitiveName(name) || /^(?:sid|session[-_]?id|access[-_]?token|private[-_]?token)$|bypass/i.test(name);

/** A parameter in an address anywhere in text: its name, then its value. */
const PARAMETER = /[?&;]([A-Za-z0-9_.-]{1,100})=([^&#;\s"<>\\]*)/g;

/**
 * A parameter's value as a reader reads it in a page: an apostrophe that opens it (`&#39;`, read) is no part of it, and
 * one that closes a quoted attribute ends it.
 */
const valuesOf = (v: string) => [v.split("'")[0], v.replace(/^'+/, '').split("'")[0]];

/** A run of escapes as it reads: UTF-8, or, when it is none, each escape a byte of its own (Latin-1). */
function readEscapes(run: string): string {
  try {
    return decodeURIComponent(run);
  } catch {
    return run.replace(/%([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  }
}

const ESCAPES = /(?:%[0-9A-Fa-f]{2})+/g;

/** The most forms of one text decodedForms reads: enough for each order of three layers of encoding. */
const MAX_FORMS = 64;

/**
 * Text and each form it reads as, its encodings undone in every order they may have been done in: its character
 * references read (`&#97;` and `&eacute;` too), its escapes read (`%2F` as `/`), and read as a form (a space as `+`,
 * then its escapes), one after another until reading changes nothing. A key in a form in a page in a feed
 * (`Ab&amp;#43;C`) is read as written; so is an address in a link in a link (`?to=https%3A%2F%2F…%253Ffile%253D…`).
 */
function decodedForms(text: string): string[] {
  const seen = new Set([text]);
  let level = [text];
  for (let depth = 0; depth < 8 && level.length; depth++) {
    const next: string[] = [];
    for (const t of level)
      for (const read of [
        decodeEntities(t),
        t.replace(ESCAPES, readEscapes),
        t.includes('+') ? t.replace(/\+/g, ' ').replace(ESCAPES, readEscapes) : t
      ])
        if (!seen.has(read) && seen.size < MAX_FORMS) {
          seen.add(read);
          next.push(read);
        }
    level = next;
  }
  return [...seen];
}

const PLACEHOLDER = /^(?:(?:Bearer|Basic|Token) )?\$\{secret:[^}]+\}$/;

/** Every file under `dir`, by its path from there. */
function filesOf(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => statSync(join(dir, f)).isFile())
    .map((f) => relative(dir, join(dir, f)))
    .sort();
}

/** Every number a JSON value holds, as its digits. */
function numbersOf(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'number') out.push(String(v));
  else if (Array.isArray(v)) for (const x of v) numbersOf(x, out);
  else if (isPlain(v)) for (const x of Object.values(v)) numbersOf(x, out);
  return out;
}

/** Every string in a JSON value, its keys included. */
function stringsOf(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringsOf(x, out);
  else if (isPlain(v))
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      stringsOf(x, out);
    }
  return out;
}

/** Whether a JSON value holds a file whose address its reply says expires (Notion's `expiry_time`), with its query still on it. */
function saysExpiring(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(saysExpiring);
  if (!isPlain(v)) return false;
  if (typeof v.url === 'string' && typeof v.expiry_time === 'string' && !v.url.startsWith(`${PATH_SIGNED_HOST}/`)) return true;
  return Object.values(v).some(saysExpiring);
}

/** A stand-in's shape, by the field of an identity it stands in for. */
const STAND_IN_FIELD: Readonly<Record<string, RegExp>> = {
  id: /^00000000-0000-4000-8000-\d{12}$/,
  name: /^Person-\d+$/,
  avatar_url: /^https:\/\/people\.example\.com\/\d+$/,
  workspace_name: /^Person-\d+$/,
  workspace_id: /^(?:00000000-0000-4000-8000-\d{12}|0{20}\d{12})$/,
  owner_email: STAND_IN_EMAIL
};

/** The fields of a reply's identities (Notion's users, a workspace) that hold anything but a stand-in. */
function identityLeftovers(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) identityLeftovers(x, out);
  else if (isPlain(v)) {
    const fields = v.object === 'user' ? ['id', 'name', 'avatar_url'] : [];
    for (const k of [...fields, 'workspace_name', 'workspace_id', 'owner_email'])
      if (typeof v[k] === 'string' && v[k] && !STAND_IN_FIELD[k].test(v[k] as string)) out.push(k);
    for (const x of Object.values(v)) identityLeftovers(x, out);
  }
  return out;
}

interface CheckedRequest {
  origin?: string;
  path: string;
  query?: Record<string, string | string[]>;
  headers?: Record<string, string>;
}

/** What a recording is checked for beyond what any committed set is: the values it was recorded with and found. */
export interface RecordedValues {
  /** The secrets it was recorded with. */
  secrets?: readonly string[];
  /** The recording account's own values the scrubber was given and found (Scrubber.personal). */
  personal?: readonly string[];
  /** The addresses replies said expire, as they were sent (Scrubber.expiring). */
  expiring?: readonly string[];
  /** Each `replace` the recording was told to make: none of what it writes over may be left, as text or as a number. */
  replaced?: ReadonlyArray<readonly [string, string]>;
}

/**
 * Credentials by their shape, found with no recording's values to look for: what the check of a committed set can see.
 * A platform whose keys have no shape of their own (Ghost's) relies on the recording's own check and its review.
 */
const CREDENTIAL_SHAPES: ReadonlyArray<readonly [string, RegExp]> = [
  ['Notion token', /\b(?:secret|ntn)_[A-Za-z0-9]{40,}/],
  ['Airtable token', /\bpat[A-Za-z0-9]{14}\.[0-9a-f]{64}\b/],
  ['Contentful token', /\bCFPAT-[A-Za-z0-9_-]{40,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['JSON web token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/]
];

/** Whether text holds `v`: a name as a word of its own (`Li` is no part of `Lightroom`), anything else wherever it is. */
const holds = (t: string, v: string) =>
  isName(v) ? new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(v)}(?![\\p{L}\\p{M}\\p{N}])`, 'u').test(t) : t.includes(v);

/**
 * Why `text` (a file of a set, or what the recorder prints, called `label`) is not safe to commit: a secret it was
 * recorded with, or a credential by its shape; an address that expires; an email address that is no stand-in; a value
 * of the recording account's own; an identity left as it was; a link's credential that is no placeholder. Each is read
 * in every form the text decodes to (decodedForms), so an escape or a character reference hides none.
 */
export function textProblems(label: string, text: string, values: RecordedValues = {}): string[] {
  const problems: string[] = [];
  const secretTexts = withLowerEscapes((values.secrets ?? []).filter((s) => s.length >= MIN_SECRET_LENGTH).flatMap(textForms));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    parsed = undefined;
  }
  const strings = parsed === undefined ? [] : stringsOf(parsed);
  // Every text the file holds, each JSON string as a reader reads it, and each in every form it decodes to: the checks
  // below look at what a link holds however deep it is written.
  const texts = [...new Set([text, unescapeSlashes(text), ...strings])].flatMap(decodedForms);
  if (texts.some((t) => secretTexts.some((s) => t.includes(s)))) problems.push(`${label} holds the key it was recorded with`);
  for (const [name, shape] of CREDENTIAL_SHAPES)
    if (texts.some((t) => shape.test(t))) problems.push(`${label} holds what looks like a ${name}`);
  const expiring = values.expiring ?? [];
  if (texts.some((t) => holdsExpiringAddress(t) || expiring.some((u) => t.includes(u))) || saysExpiring(parsed))
    problems.push(`${label} holds an address that expires`);
  for (const f of new Set(identityLeftovers(parsed))) problems.push(`${label} holds a user's ${f} that is no stand-in`);
  // A number is written over only where a reply holds it as one: as text, any number may be it by chance.
  const personal = (values.personal ?? []).filter((v) => !isNumber(v));
  if (personal.some((v) => texts.some((t) => holds(t, v)))) problems.push(`${label} holds a value of the recording account's own`);
  // What a `replace` writes over, each origin also as an address writes it, left where a form or a number escaped it.
  // Where its stand-in holds it (`https://cms.example.com` as `https://cms.example.com.test`), it is looked for in what
  // is left once each stand-in, and the origin of one with a path (as a request's origin is recorded), is set aside. A
  // number is also looked for as a number, as JSON reads it.
  const numbers = parsed === undefined ? [] : numbersOf(parsed);
  const replaced = withOrigins(values.replaced ?? []).filter(([from]) => from.length >= MIN_SECRET_LENGTH);
  const leftover = (t: string, from: string, to: string) => {
    const origin = /^https?:\/\//i.test(to) && URL.canParse(to) ? new URL(to).origin : undefined;
    let rest = t;
    for (const standIn of [to, ...(origin && origin !== to ? [origin] : [])])
      if (standIn.includes(from)) rest = rest.split(standIn).join('\0');
    return rest.includes(from);
  };
  const asNumber = (from: string) => asJsonNumber(from) !== undefined && numbers.includes(asJsonNumber(from)!);
  if (replaced.some(([from, to]) => texts.some((t) => leftover(t, from, to)) || asNumber(from)))
    problems.push(`${label} holds a value it was told to write over`);
  // A link's credential (`?access_token=…`), whether or not the sync asks it: a placeholder, or nothing.
  const carried = new Set(
    texts.flatMap((t) =>
      [...t.matchAll(PARAMETER)]
        .filter(([, k, v]) => isCredentialName(k) && valuesOf(v).some((x) => x && !PLACEHOLDER.test(x)))
        .map(([, k]) => k)
    )
  );
  for (const k of carried) problems.push(`${label} holds an address that carries ${k} as something other than a secret’s placeholder`);
  for (const m of new Set(texts.flatMap((t) => [...t.matchAll(EMAIL)].map((x) => x[0]))))
    if (!STAND_IN_EMAIL.test(m)) problems.push(`${label} holds the email address ${m}`);
  return problems;
}

/**
 * Why the set of replies in `dir` is not safe to commit (empty when it is): a file that is neither UTF-8 text nor a
 * placeholder picture; anything textProblems finds in a text, or a secret in a picture's bytes; and any request that
 * asks an address that expires or sends a credential that is no placeholder. `values` are the recording's, which only
 * the recorder has: a committed set is checked without them.
 */
export function replySetProblems(dir: string, values: RecordedValues = {}): string[] {
  const problems: string[] = [];
  const secretTexts = withLowerEscapes((values.secrets ?? []).filter((s) => s.length >= MIN_SECRET_LENGTH).flatMap(textForms));
  for (const file of filesOf(dir)) {
    const bytes = readFileSync(join(dir, file));
    if (isPicture(bytes)) {
      for (const p of pictureProblems(bytes)) problems.push(`${file} ${p}`);
      const raw = bytes.toString('latin1');
      if (secretTexts.some((s) => raw.includes(s))) problems.push(`${file} holds the key it was recorded with`);
      continue;
    }
    const text = utf8Text(bytes);
    if (text === undefined) {
      problems.push(`${file} is not UTF-8 text with no byte order mark, which is all a set holds besides placeholder pictures`);
      // Read byte by byte all the same, for the key.
      if (decodedForms(bytes.toString('latin1')).some((t) => secretTexts.some((s) => t.includes(s))))
        problems.push(`${file} holds the key it was recorded with`);
      continue;
    }
    problems.push(...textProblems(file, text, values));
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      continue;
    }
    const exchanges =
      isPlain(parsed) && Array.isArray(parsed.exchanges)
        ? (parsed.exchanges as Array<{ request?: CheckedRequest; response?: { headers?: Record<string, string> } }>)
        : [];
    exchanges.forEach((x, i) => {
      const r = x?.request;
      if (!r || typeof r.path !== 'string') return;
      const said = `${file}’s exchange ${i}`;
      const pairs = Object.entries(r.query ?? {}).flatMap(([k, v]) =>
        Array.isArray(v) ? v.map((y): [string, string] => [k, y]) : [[k, v] as [string, string]]
      );
      const asked = `${r.origin ?? 'https://replay.invalid'}${r.path}${pairs.length ? `?${new URLSearchParams(pairs)}` : ''}`;
      if (holdsExpiringAddress(asked)) problems.push(`${said} asks an address that expires`);
      for (const [k, v] of pairs)
        if (isCredentialName(k) && !PLACEHOLDER.test(v)) problems.push(`${said} sends ${k} as something other than a secret’s placeholder`);
      for (const [h, v] of Object.entries(r.headers ?? {}))
        if (isCredentialName(h) && !PLACEHOLDER.test(v)) problems.push(`${said} sends ${h} as something other than a secret’s placeholder`);
      // A redirect's address is the next request's: its query is held to the same.
      const location = x?.response?.headers?.location;
      if (typeof location === 'string' && URL.canParse(location))
        for (const [k, v] of new URL(location).searchParams)
          if (isCredentialName(k) && !PLACEHOLDER.test(v))
            problems.push(`${said} redirects with ${k} as something other than a secret’s placeholder`);
    });
  }
  return problems;
}
