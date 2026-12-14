/**
 * Embedded content a page can show from another site: a booking calendar, an audio player, a newsletter form. The
 * author pastes the content's HTTPS address, or the embed code a service gives (one <iframe>), from which only the
 * address is read: no other markup or script of the paste reaches the site. The frame is sandboxed, and by default a
 * visitor's browser loads it only when the visitor presses Show. The editor reads addresses here; the exported site
 * runs its own copy of this reader (embedJs in src/generator/embed.ts), which tests keep in step with this one.
 *
 * A third-party widget (#5511) is the other kind of paste: the markup a booking calendar, a review badge or a
 * newsletter form mounts itself into, with the HTTPS scripts that do it (parseWidget). Only the markup and script
 * attributes listed here pass, never a script of the paste's own or an attribute that runs one, and the site builds
 * what passed itself rather than writing the paste into the page. Its scripts run on the published site alone, after
 * the visitor's consent where the site asks for it, and only for snippets the author placed (engine/widgets.ts).
 */
import { isBinding, type ComponentDefinition, type OwnerRef } from './types';
import type { EditOperation } from './ops';
import { BOOKING_PRESETS, type BookingPreset } from './booking-presets';

/** Embedded content, as its address names it. */
export interface EmbedSource {
  /** The frame's address, as the URL parser writes it; for a widget, its first script's. */
  src: string;
  /** The site it loads from, as a person reads it ("cal.com"); for a widget, its first script's. */
  host: string;
  /** A third-party widget's markup and scripts, for a widget snippet; absent for framed content. */
  widget?: EmbedWidget;
  /** The booking service framed content is from (BookingPreset.id), for a page of one embeds recognise; absent otherwise. */
  booking?: string;
  /**
   * The page a visitor opens to see the content on its own site, where that isn't `src`: a Cal.com booking page without
   * the settings the frame takes (#5782), which would hide its details there too.
   */
  link?: string;
}

/** One piece of a widget's markup: an element with its checked attributes, or text. */
export type WidgetNode = { tag: string; attrs: Array<[string, string]>; children: WidgetNode[] } | { text: string };

/** One of a widget's scripts: its HTTPS address and its other checked attributes, in the order the paste gives them. */
export interface WidgetScript {
  src: string;
  attrs: Array<[string, string]>;
}

/** A third-party widget, as parseWidget reads it from a paste. */
export interface EmbedWidget {
  /** The markup its scripts mount into, outermost first. */
  nodes: WidgetNode[];
  /** Its scripts, in order. */
  scripts: WidgetScript[];
  /** The sites it loads from as it shows (its scripts', then its pictures'), as a person reads them, in order and once each. */
  hosts: string[];
}

/** What an author's embed address amounts to. */
export type EmbedCheck = { status: 'empty' } | { status: 'unsupported'; message: string } | { status: 'ok'; source: EmbedSource };

/** How long a paste can be: embed code is longer than the address it carries. */
export const MAX_EMBED_PASTE = 4096;
const MAX_URL = 2048;
const CONTROL = /[\u0000-\u001f\u007f]/;
/** A website's name: dot-separated labels of letters, digits and hyphens (an internationalised one as the URL parser writes it). */
const HOSTNAME = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}$/i;
/** One opening tag's attributes, quoted values kept whole so a `>` inside one does not end the tag. */
const IFRAME_OPEN = /^<iframe(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/i;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;
const ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  sol: '/',
  colon: ':',
  quest: '?',
  equals: '=',
  num: '#',
  percnt: '%',
  plus: '+',
  comma: ',',
  period: '.',
  semi: ';',
  excl: '!',
  lpar: '(',
  rpar: ')',
  lowbar: '_'
};

/** The frame shapes an author can choose, as CSS aspect ratios; `fixed` is a height of its own. */
export const EMBED_SIZES: Record<string, string | null> = { '16:9': '16 / 9', '4:3': '4 / 3', '1:1': '1 / 1', fixed: null };
export const EMBED_HEIGHT = { min: 100, max: 1600, default: 480 };

/**
 * What a sandboxed embed may do: run its own script with its own site's storage (schedulers and players need both),
 * send its forms, and open a window (a booking's confirmation, a payment) that is not sandboxed itself. It can never
 * reach the page around it.
 */
export const EMBED_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox';
/**
 * The same, for content served from the page's own site: its script runs without the site's origin, since with it
 * the frame could reach into the page around it.
 */
export const EMBED_SANDBOX_OWN_SITE = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';
/** Whitespace and the invisible characters a title can hold without saying anything. */
export const BLANK_TITLE = /[\s\u200b-\u200d\u2060\ufeff]+/g;
export const EMBED_ALLOW = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';

/** An attribute value with its character references read once. */
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return Object.hasOwn(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : whole;
  });
}

/** The address a paste carries: the paste itself, or the src of the one <iframe> in embed code. */
function pastedAddress(raw: string): { url: string } | { error: string } {
  const s = raw.trim();
  if (!s.startsWith('<')) return { url: s };
  const open = IFRAME_OPEN.exec(s);
  if (!open || /<script\b/i.test(s) || (s.match(/<iframe(?=[\s/>])/gi) ?? []).length > 1)
    return { error: 'This embed code isn’t a single <iframe>. Paste the address of the content, or embed code with one <iframe> in it.' };
  let src: string | undefined;
  for (const m of open[1].matchAll(ATTRIBUTE)) {
    const name = m[1].toLowerCase();
    if (name === 'srcdoc')
      return { error: 'This embed code writes its content into the page itself. Paste the address of the content instead.' };
    if (name !== 'src') continue;
    if (src !== undefined) return { error: 'This embed code names more than one address.' };
    src = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return src?.trim() ? { url: src.trim() } : { error: 'This embed code has no address in it.' };
}

/**
 * The booking service a frame's address is from, or undefined: its site, without "www.", is one a preset names. The
 * site's copy (embedJs) reads it the same way, from the same list.
 */
export function bookingPreset(src: string, presets: readonly BookingPreset[] = BOOKING_PRESETS): BookingPreset | undefined {
  if (!presets.length) return undefined;
  let host: string;
  try {
    host = new URL(src).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
  return presets.find((p) => p.hosts.includes(host));
}

/**
 * Whether a paste names content an embed can show, and if not, why not. Framed content from a booking service in
 * `presets` says which (EmbedSource.booking).
 */
export function checkEmbedUrl(raw: unknown, presets: readonly BookingPreset[] = BOOKING_PRESETS): EmbedCheck {
  if (typeof raw !== 'string' || !raw.trim()) return { status: 'empty' };
  if (raw.length > MAX_EMBED_PASTE) return { status: 'unsupported', message: `This is longer than ${MAX_EMBED_PASTE} characters.` };
  // Calendly's inline widget and Cal.com's inline embed are a booking page in a frame, so none of their script is run.
  const calendlyCode = calendlySnippet(raw);
  const calcomCode = calendlyCode ? null : calcomSnippet(raw);
  const snippet = calendlyCode ?? calcomCode;
  if (snippet && 'error' in snippet) return { status: 'unsupported', message: snippet.error };
  // Other code with a script in it is a widget, or nothing an embed can show.
  if (!snippet && isWidgetPaste(raw)) {
    const read = parseWidget(raw);
    if ('error' in read) return { status: 'unsupported', message: read.error };
    const [first] = read.widget.scripts;
    return { status: 'ok', source: { src: first.src, host: read.widget.hosts[0], widget: read.widget } };
  }
  const pasted = snippet ?? pastedAddress(raw);
  if ('error' in pasted) return { status: 'unsupported', message: pasted.error };
  let s = pasted.url;
  if (s.length > MAX_URL || CONTROL.test(s) || /[\s\\]/.test(s)) return { status: 'unsupported', message: 'This isn’t a web address.' };
  // A path on whatever site the code came from names no site of its own.
  if (/^[/.]/.test(s) && !s.startsWith('//'))
    return {
      status: 'unsupported',
      message: 'This is a path on another site, not a full web address. Paste the address that starts with https://.'
    };
  // Addresses are often pasted without their scheme: "cal.com/…".
  if (s.startsWith('//')) s = 'https:' + s;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { status: 'unsupported', message: 'This isn’t a web address.' };
  }
  if (u.protocol !== 'https:')
    return { status: 'unsupported', message: 'Embedded content must load over a secure connection: its address starts with https://.' };
  if (u.username || u.password || u.port || !HOSTNAME.test(u.hostname) || /^[\d.]+$/.test(u.hostname))
    return { status: 'unsupported', message: 'This isn’t the address of a website.' };
  const calendly = calendlyAddress(u);
  // The widget's address is a scheduling page of Calendly's, never another site's.
  if (calendly === null || (calendlyCode && calendly === undefined)) return { status: 'unsupported', message: CALENDLY_PAGE_REFUSED };
  const calcom = calcomAddress(u);
  if (calcom === null) return { status: 'unsupported', message: CALCOM_PAGE_REFUSED };
  const src = calendly ?? calcom ?? spotifyEmbed(u);
  if (src === null)
    return {
      status: 'unsupported',
      message:
        'Spotify only shows its content in other sites through its embed code. On Spotify, choose Share, then Embed, and paste the code it gives.'
    };
  const source: EmbedSource = { src, host: calcom ? 'app.cal.com' : u.hostname.replace(/^www\./, '') };
  const booking = bookingPreset(src, presets);
  if (booking) source.booking = booking.id;
  if (calcom) source.link = calcom.replace(/\?.*$/, '');
  return { status: 'ok', source };
}

/** Whether a paste is code with a script in it, which only a widget can be. */
export const isWidgetPaste = (raw: unknown): raw is string =>
  typeof raw === 'string' && raw.trim().startsWith('<') && /<script\b/i.test(raw);

/** The most a widget may hold: scripts, elements, and elements inside one another. */
export const WIDGET_LIMITS = { scripts: 4, elements: 64, depth: 8 };
/** The elements a widget's markup may have: containers, text, links and pictures. */
const WIDGET_TAGS = new Set(['div', 'span', 'p', 'a', 'img', 'blockquote', 'br', 'strong', 'em', 'b', 'i', 'small']);
const WIDGET_VOID = new Set(['img', 'br']);
/** Attributes any element of a widget may have, beside aria-* and data-*. */
const WIDGET_ATTRS = new Set(['id', 'class', 'title', 'role', 'lang', 'dir', 'style']);
/** And those of one element alone; an address in them must be an HTTPS one. */
const WIDGET_OWN_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'target', 'rel']),
  img: new Set(['src', 'alt', 'width', 'height', 'loading']),
  blockquote: new Set(['cite'])
};
const WIDGET_ADDRESS_ATTRS = new Set(['href', 'src', 'cite']);
/** What a widget's script may say of itself beside its address. */
const SCRIPT_ATTRS = new Set(['src', 'async', 'defer', 'type', 'charset', 'crossorigin', 'id', 'integrity', 'referrerpolicy']);
const SCRIPT_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);
const REFERRER_POLICIES = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url'
]);
const INTEGRITY = /^(?:sha(?:256|384|512)-[A-Za-z0-9+/]+={0,2}\s*)+$/;
/** The sizes a widget's container may set itself: the widgets that size themselves read them. */
const WIDGET_STYLE_PROPS = new Set(['width', 'min-width', 'max-width', 'height', 'min-height', 'max-height']);
const WIDGET_STYLE_VALUE = /^(?:\d{1,5}(?:\.\d{1,3})?(?:px|%|em|rem|vh|vw)?|auto)$/i;
/** A value that would run script or load something of its own if a widget's code took it for an address. */
const SCRIPT_SCHEME = /^(?:javascript|vbscript|data):/i;
/** A setting that is an address but not an HTTPS one: plain http, or one that takes the page's own scheme. */
const INSECURE_ADDRESS = /^(?:http:|\/\/)/i;
/** A tag that closes as it opens (`<br />`): its last `/` stands apart from any value, which can end in one itself. */
const SELF_CLOSING = /(?:^|[\s"'])\/\s*$/;
/** An attribute's name as a widget may write one: a letter, then letters, digits, hyphens, dots and underscores. */
const ATTRIBUTE_NAME = /^[a-z][a-z0-9._-]*$/;
/** The page's own element its skip link goes to, which a widget's id must never take. */
const PAGE_IDS = new Set(['main']);
const TAG_OPEN = /^<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/;
const TAG_CLOSE = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/;

/** An HTTPS address a widget names, as the URL parser writes it, or null for anything else. */
function widgetAddress(value: string): string | null {
  const v = value.trim();
  if (!/^https:\/\//i.test(v) || v.length > MAX_URL || CONTROL.test(v) || /[\s\\]/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !HOSTNAME.test(u.hostname) || /^[\d.]+$/.test(u.hostname))
    return null;
  return u.href;
}

/** Whether an id is one the page keeps for itself: SiteOrigin Studio's own, or the element its skip link goes to. */
const keptId = (value: string): boolean => /^so-/i.test(value.trim()) || PAGE_IDS.has(value.trim().toLowerCase());

/** A tag's attributes, each read once, or why they can't be: a repeated one, or text that is none. */
function widgetAttributes(raw: string, tag: string): Array<[string, string]> | string {
  const out: Array<[string, string]> = [];
  const body = SELF_CLOSING.test(raw) ? raw.replace(/\/\s*$/, '') : raw;
  // What lies between the attributes read: anything but space there is text no attribute holds.
  let gaps = '';
  let at = 0;
  for (const m of body.matchAll(ATTRIBUTE)) {
    const name = m[1].toLowerCase();
    // Each attribute stands apart from the one before it, as browsers read them.
    if (m.index === at || !ATTRIBUTE_NAME.test(name)) return `The <${tag}> in this code has attributes that can’t be read.`;
    if (out.some(([n]) => n === name)) return `The <${tag}> in this code has its ${name} attribute twice.`;
    out.push([name, decode(m[2] ?? m[3] ?? m[4] ?? '')]);
    gaps += body.slice(at, m.index);
    at = m.index + m[0].length;
  }
  gaps += body.slice(at);
  return gaps.trim() ? `The <${tag}> in this code has attributes that can’t be read.` : out;
}

/** The checked value of one attribute of a widget's markup, or why it is refused. */
function widgetAttribute(tag: string, name: string, value: string): { value: string } | { error: string } {
  if (/^on/.test(name)) return { error: `The <${tag}> in this code has an ${name} attribute, which runs script. Widgets can’t have one.` };
  if (name.startsWith('data-so-') || (name === 'id' && keptId(value)))
    return {
      error: `The <${tag}> in this code uses ${name === 'id' ? `the id ${value.trim()}` : name}, which SiteOrigin Studio keeps for itself.`
    };
  const own = WIDGET_OWN_ATTRS[tag];
  if (!WIDGET_ATTRS.has(name) && !name.startsWith('aria-') && !name.startsWith('data-') && !own?.has(name))
    return { error: `The <${tag}> in this code has a ${name} attribute, which widgets can’t have.` };
  if (/^data-/.test(name) || name.startsWith('aria-')) {
    const bare = value.replace(/[\s\u0000-\u001f]+/g, '');
    if (SCRIPT_SCHEME.test(bare))
      return { error: `The ${name} of the <${tag}> in this code is a script or data address. Widgets can’t have one.` };
    // A setting that is an address (a scheduler's page, say) is an HTTPS one, as the widget's own addresses are.
    if (name.startsWith('data-') && INSECURE_ADDRESS.test(bare))
      return { error: `The ${name} of the <${tag}> in this code is an address that doesn’t start with https://.` };
    return { value };
  }
  if (WIDGET_ADDRESS_ATTRS.has(name)) {
    const href = widgetAddress(value);
    return href ? { value: href } : { error: `The ${name} of the <${tag}> in this code isn’t an address that starts with https://.` };
  }
  if (name === 'style') {
    const parts = value
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean);
    const style: string[] = [];
    for (const d of parts) {
      const at = d.indexOf(':');
      const prop = d.slice(0, at).trim().toLowerCase();
      const v = d.slice(at + 1).trim();
      if (at < 1 || !WIDGET_STYLE_PROPS.has(prop) || !WIDGET_STYLE_VALUE.test(v))
        return { error: `The style of the <${tag}> in this code sets more than its size. Widgets may set only their width and height.` };
      style.push(`${prop}: ${v}`);
    }
    return { value: style.join('; ') };
  }
  if (name === 'target' && !/^_(?:blank|self)$/i.test(value))
    return { error: `The <${tag}> in this code opens its link in a window widgets can’t name.` };
  // A link never hands the page it opens a way back to this one.
  if (name === 'rel')
    return {
      value: value
        .split(/\s+/)
        .filter((r) => r && r.toLowerCase() !== 'opener')
        .join(' ')
    };
  if ((name === 'width' || name === 'height') && !/^\d{1,5}$/.test(value.trim()))
    return { error: `The ${name} of the <${tag}> in this code isn’t a number of pixels.` };
  return { value };
}

/** A widget's script, checked: its address and the attributes it may have. */
function widgetScript(attrs: Array<[string, string]>): WidgetScript | string {
  let src: string | null = null;
  const out: Array<[string, string]> = [];
  for (const [name, value] of attrs) {
    if (/^on/.test(name)) return `A <script> in this code has an ${name} attribute, which runs script of its own. Widgets can’t have one.`;
    if (!SCRIPT_ATTRS.has(name) && !name.startsWith('data-'))
      return `A <script> in this code has a ${name} attribute, which widgets’ scripts can’t have.`;
    if (name.startsWith('data-so-') || (name === 'id' && keptId(value)))
      return `A <script> in this code uses ${name === 'id' ? `the id ${value.trim()}` : name}, which SiteOrigin Studio keeps for itself.`;
    if (name === 'src') {
      src = widgetAddress(value);
      if (!src) return 'A <script> in this code loads from an address that doesn’t start with https://.';
      continue;
    }
    const v = value.trim();
    if ((name === 'async' || name === 'defer') && v && v.toLowerCase() !== name)
      return `A <script> in this code gives ${name} a value of its own.`;
    if (name === 'type' && !SCRIPT_TYPES.has(v.toLowerCase())) return 'A <script> in this code isn’t JavaScript.';
    if (name === 'charset' && v.toLowerCase() !== 'utf-8') return 'A <script> in this code is in a character set other than UTF-8.';
    if (name === 'crossorigin' && v && v.toLowerCase() !== 'anonymous')
      return 'A <script> in this code asks to send the visitor’s sign-in to its site.';
    if (name === 'integrity' && !INTEGRITY.test(v)) return 'A <script> in this code has an integrity value that isn’t a hash.';
    if (name === 'referrerpolicy' && !REFERRER_POLICIES.has(v.toLowerCase()))
      return 'A <script> in this code has a referrer policy browsers don’t know.';
    if (name.startsWith('data-') && SCRIPT_SCHEME.test(v.replace(/[\s\u0000-\u001f]+/g, '')))
      return `The ${name} of a <script> in this code is a script or data address. Widgets can’t have one.`;
    if (name.startsWith('data-') && INSECURE_ADDRESS.test(v.replace(/[\s\u0000-\u001f]+/g, '')))
      return `The ${name} of a <script> in this code is an address that doesn’t start with https://.`;
    out.push([name, name === 'type' || name === 'charset' || name === 'crossorigin' ? v.toLowerCase() : value]);
  }
  return src ? { src, attrs: out } : 'A <script> in this code has no address: widgets load their scripts from their own site.';
}

/**
 * A third-party widget a paste holds: the markup its scripts mount into (WIDGET_TAGS, with the attributes
 * widgetAttribute allows) and one or more external HTTPS scripts at its top level, each with nothing written inside
 * it. Anything else is refused with what is wrong: a script of the paste's own, an attribute that runs one, an address
 * that isn't HTTPS, another element (a frame, a form, a style), or more than WIDGET_LIMITS allows.
 */
export function parseWidget(raw: string): { widget: EmbedWidget } | { error: string } {
  const s = raw.trim();
  const root: WidgetNode[] = [];
  const scripts: WidgetScript[] = [];
  const open: Array<{ tag: string; children: WidgetNode[] }> = [];
  let elements = 0;
  let i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    const parent = open.length ? open[open.length - 1].children : root;
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->', 4);
      if (end < 0) return { error: 'This code has a comment that never ends.' };
      i += end + 3;
      continue;
    }
    if (!rest.startsWith('<')) {
      const end = rest.indexOf('<');
      const text = end < 0 ? rest : rest.slice(0, end);
      i += text.length;
      if (!text.trim()) continue;
      if (!open.length) return { error: 'This code has text outside its elements. Paste the code the service gives, as it gives it.' };
      parent.push({ text: decode(text) });
      continue;
    }
    const close = TAG_CLOSE.exec(rest);
    if (close) {
      const tag = close[1].toLowerCase();
      if (open[open.length - 1]?.tag !== tag) return { error: `This code closes a <${tag}> it never opened.` };
      open.pop();
      i += close[0].length;
      continue;
    }
    const m = TAG_OPEN.exec(rest);
    if (!m) return { error: 'This code has a < that starts no element.' };
    const tag = m[1].toLowerCase();
    const attrs = widgetAttributes(m[2], tag);
    if (typeof attrs === 'string') return { error: attrs };
    i += m[0].length;
    if (tag === 'script') {
      if (open.length) return { error: 'A <script> in this code is inside another element. Widgets’ scripts stand on their own.' };
      const end = s.slice(i).search(/<\/script\s*>/i);
      if (end < 0) return { error: 'A <script> in this code never ends.' };
      if (s.slice(i, i + end).trim())
        return { error: 'A <script> in this code has script written inside it. Only scripts loaded from an https:// address can run.' };
      i += end + (/<\/script\s*>/i.exec(s.slice(i + end))?.[0].length ?? 0);
      const script = widgetScript(attrs);
      if (typeof script === 'string') return { error: script };
      scripts.push(script);
      if (scripts.length > WIDGET_LIMITS.scripts) return { error: `This code loads more than ${WIDGET_LIMITS.scripts} scripts.` };
      continue;
    }
    if (!WIDGET_TAGS.has(tag))
      return { error: `This code has a <${tag}>, which widgets can’t have. They may have only containers, text, links and pictures.` };
    const checked: Array<[string, string]> = [];
    for (const [name, value] of attrs) {
      const a = widgetAttribute(tag, name, value);
      if ('error' in a) return a;
      checked.push([name, a.value]);
    }
    const node = { tag, attrs: checked, children: [] as WidgetNode[] };
    parent.push(node);
    if (++elements > WIDGET_LIMITS.elements) return { error: `This code has more than ${WIDGET_LIMITS.elements} elements.` };
    if (WIDGET_VOID.has(tag)) continue;
    if (SELF_CLOSING.test(m[2])) return { error: `This code closes a <${tag}> as it opens it, which browsers don’t do.` };
    open.push(node);
    if (open.length > WIDGET_LIMITS.depth) return { error: `This code has elements more than ${WIDGET_LIMITS.depth} deep.` };
  }
  if (open.length) return { error: `This code never closes its <${open[open.length - 1].tag}>.` };
  if (!scripts.length) return { error: 'This code has no script that loads from an https:// address.' };
  if (!root.some((n) => 'tag' in n))
    return { error: 'This code has scripts but nothing for them to show in. Paste the whole code the service gives, with its <div>.' };
  // The sites it loads from as it shows: its scripts', then its pictures'.
  const pictures: string[] = [];
  const walk = (nodes: WidgetNode[]): void => {
    for (const n of nodes)
      if ('tag' in n) {
        if (n.tag === 'img') for (const [k, v] of n.attrs) if (k === 'src') pictures.push(v);
        walk(n.children);
      }
  };
  walk(root);
  const hosts = [...new Set([...scripts.map((x) => x.src), ...pictures].map((u) => new URL(u).hostname.replace(/^www\./, '')))];
  return { widget: { nodes: root, scripts, hosts } };
}

/** A Spotify page of one track, album, playlist, episode or show, maybe for one language (/intl-de/track/…). */
const SPOTIFY_PAGE = /^\/(?:intl-[a-z]+(?:-[a-z]+)?\/)?(track|album|playlist|episode|show)\/([A-Za-z0-9]+)\/?$/i;
/** Spotify's own players, as its embed code names them. */
const SPOTIFY_PLAYER = /^\/(?:embed\/(?:track|album|playlist|episode|show|artist)|embed-podcast\/(?:episode|show))\/[A-Za-z0-9]+\/?$/;

/**
 * The frame address for a Spotify address: Spotify lets other sites frame only its players, so a track, album,
 * playlist, episode or show page becomes its player, and any other page of open.spotify.com is null. Another site's
 * address stays as it is. The site’s copy (embedJs) reads Spotify the same way.
 */
function spotifyEmbed(u: URL): string | null {
  if (u.hostname !== 'open.spotify.com' || SPOTIFY_PLAYER.test(u.pathname)) return u.href;
  const page = SPOTIFY_PAGE.exec(u.pathname);
  return page ? `https://open.spotify.com/embed/${page[1].toLowerCase()}/${page[2]}` : null;
}

/** A comment, or a quoted value, which keeps whatever looks like a comment inside it. */
const COMMENT_OR_QUOTED = /<!--[\s\S]*?-->|("[^"]*"|'[^']*')/g;
/** An element's opening tag, with its attributes. */
const ANY_TAG = /<([a-z][a-z0-9-]*)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
/** The inline widget as Calendly gives it: its empty box, then its script. */
const CALENDLY_SNIPPET =
  /^<div(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>\s*<\/div\s*>(?:\s*<script(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>\s*<\/script\s*>)?$/i;
const CALENDLY_SCRIPT = /^(?:https:)?\/\/assets\.calendly\.com\/assets\/external\/widget\.js$/;
const CALENDLY_CODE_REFUSED =
  'This Calendly code is more than its inline widget. Paste your scheduling link instead, such as calendly.com/your-name/30min.';
const CALENDLY_PAGE_REFUSED = 'This isn’t a Calendly booking page. Paste your scheduling link, such as calendly.com/your-name/30min.';

/** Every value one attribute of a tag has. */
const attributeValues = (raw: string, name: string): string[] =>
  [...raw.matchAll(ATTRIBUTE)].filter((m) => m[1].toLowerCase() === name).map((m) => decode(m[2] ?? m[3] ?? m[4] ?? '').trim());

/** Whether an element is Calendly's inline widget's box. */
const isCalendlyBox = (attrs: string): boolean =>
  attributeValues(attrs, 'class').some((c) => c.split(/\s+/).includes('calendly-inline-widget'));

/** Whether a script's address is on the site Calendly serves its widgets from. */
function fromCalendly(src: string): boolean {
  try {
    return new URL(src, 'https://unnamed.invalid').hostname.replace(/\.$/, '') === 'assets.calendly.com';
  } catch {
    return false;
  }
}

/**
 * The scheduling address Calendly's inline widget code names (its data-url), why code of Calendly's can't be read, or
 * null for code that is none of Calendly's. Nothing of the code but that address reaches the site, and code with
 * anything more in it is refused, so it never runs as a widget. The site’s copy (embedJs) reads it the same way.
 */
function calendlySnippet(raw: string): { url: string } | { error: string } | null {
  if (!raw.trim().startsWith('<')) return null;
  const code = raw.replace(COMMENT_OR_QUOTED, (_, quoted: string | undefined) => quoted ?? '').trim();
  // Read as a browser reads it, so no spelling of Calendly's code passes as some other widget.
  const calendly = [...code.matchAll(ANY_TAG)].some(
    ([, tag, attrs]) => isCalendlyBox(attrs) || (tag.toLowerCase() === 'script' && attributeValues(attrs, 'src').some(fromCalendly))
  );
  if (!calendly) return null;
  const shape = CALENDLY_SNIPPET.exec(code);
  if (!shape) return { error: CALENDLY_CODE_REFUSED };
  const [, box, script] = shape;
  const urls = attributeValues(box, 'data-url');
  const scripts = script === undefined ? null : attributeValues(script, 'src');
  if (!isCalendlyBox(box) || urls.length !== 1 || !urls[0] || (scripts && (scripts.length !== 1 || !CALENDLY_SCRIPT.test(scripts[0]))))
    return { error: CALENDLY_CODE_REFUSED };
  return { url: urls[0] };
}

/** Pages of calendly.com that book nothing: its own, where a scheduling link has its owner's name. */
const CALENDLY_RESERVED = new Set(
  (
    'about app assets blog careers compare customers dashboard developers enterprise event_types features help integrations ' +
    'legal log-in login logout password pricing privacy resources scheduling security sign-up signup solutions terms users'
  ).split(' ')
);
const CALENDLY_SEGMENT = /^[A-Za-z0-9_.~-]+$/;
/** The time an event's link may end with, to open the calendar at it. */
const CALENDLY_TIME = /^\d{4}-\d{2}-\d{2}T[0-9A-Za-z:%+.-]+$/;
/** The settings of a Calendly frame that are on or off, and its colours, in the order an address writes them. */
export const CALENDLY_FLAGS = ['hide_event_type_details', 'hide_gdpr_banner'] as const;
export const CALENDLY_COLORS = ['background_color', 'text_color', 'primary_color'] as const;
export type CalendlySetting = (typeof CALENDLY_FLAGS)[number] | (typeof CALENDLY_COLORS)[number];

/** A colour as Calendly takes one, six hex digits without the "#", or null for anything else. */
export function calendlyColor(value: string): string | null {
  const hex = value.trim().replace(/^#/, '').toLowerCase();
  return /^[0-9a-f]{6}$/.test(hex) ? hex : null;
}

/**
 * A Calendly address's query as the frame takes it: what describes the embedding page dropped (the frame says it
 * itself), each setting it knows written once in a fixed order or dropped where it says nothing usable, and everything
 * else (campaign tracking, say) as it was.
 */
function calendlyQuery(search: string): string {
  const kept: string[] = [];
  const settings = new Map<string, string[]>();
  for (const piece of search.slice(1).split('&')) {
    if (!piece) continue;
    // Behind a "&", so a "?" the piece starts with stays part of its name.
    const [entry] = new URLSearchParams(`&${piece}`);
    const [key, value] = entry ?? ['', ''];
    if (key === 'embed_domain' || key === 'embed_type') continue;
    if ((CALENDLY_FLAGS as readonly string[]).includes(key) || (CALENDLY_COLORS as readonly string[]).includes(key))
      settings.set(key, [...(settings.get(key) ?? []), value]);
    else kept.push(piece);
  }
  for (const key of [...CALENDLY_FLAGS, ...CALENDLY_COLORS]) {
    const flag = (CALENDLY_FLAGS as readonly string[]).includes(key);
    const values = (settings.get(key) ?? []).map((v) => (flag ? (v === '1' ? v : null) : calendlyColor(v)));
    if (values[0] && values.every((v) => v === values[0])) kept.push(`${key}=${values[0]}`);
  }
  return kept.length ? `?${kept.join('&')}` : '';
}

/**
 * The frame address for a Calendly scheduling link (a person's page, one of their events, one at a set time, or a
 * /d/ link); null for any other page of Calendly's, and undefined for another site's address. The site’s copy
 * (embedJs) reads Calendly the same way.
 */
function calendlyAddress(u: URL): string | null | undefined {
  if (!/(?:^|\.)calendly\.com$/.test(u.hostname)) return undefined;
  if (u.hostname !== 'calendly.com' && u.hostname !== 'www.calendly.com') return null;
  const parts = u.pathname.replace(/^\/|\/$/g, '').split('/');
  const first = parts[0].toLowerCase();
  const timed = first !== 'd' && parts.length === 3 && CALENDLY_TIME.test(parts[2]);
  const names = timed ? parts.slice(0, 2) : parts;
  if (first === 'd' ? names.length < 2 || names.length > 3 : names.length > 2 || CALENDLY_RESERVED.has(first)) return null;
  if (!names.every((p) => CALENDLY_SEGMENT.test(p))) return null;
  return `https://calendly.com/${parts.join('/')}${calendlyQuery(u.search)}`;
}

/**
 * The Calendly frame address a paste names, or null for anything that is none, and for one too long to be read again
 * once stored (its characters written out as an address writes them).
 */
export function calendlyLink(raw: unknown): string | null {
  const source = parseEmbedUrl(raw);
  return source && !source.widget && source.host === 'calendly.com' && source.src.length <= MAX_URL ? source.src : null;
}

/** A Calendly frame address with one of its settings given `value`, or left to Calendly's own where `value` is empty. */
export function withCalendlySetting(src: string, key: CalendlySetting, value: string): string {
  const u = new URL(src);
  const pieces = u.search
    .slice(1)
    .split('&')
    .filter((piece) => piece && !new URLSearchParams(`&${piece}`).has(key));
  if (value) pieces.push(`${key}=${encodeURIComponent(value)}`);
  // Written as text: the URL's own setter would take a "?" off the first setting's name, making it another one.
  const next = calendlyAddress(new URL(`${u.origin}${u.pathname}?${pieces.join('&')}`));
  return next && next.length <= MAX_URL ? next : src;
}

/**
 * The sites Cal.com serves its hosted booking pages from (#5782). A link from any of them is stored as app.cal.com's,
 * the site its embed frames them from (Cal.com's own embed moves cal.com there too), so the calendar names the site it
 * loads from wherever it says so.
 */
const CALCOM_HOSTS = new Set(['cal.com', 'www.cal.com', 'app.cal.com']);
/** Where Cal.com's booking pages are framed from, and the only site whose messages the frame answers. */
export const CALCOM_FRAME_ORIGIN = 'https://app.cal.com';
/** The settings a Cal.com booking frame takes, in the order an address writes them, with the values each may have. */
export const CALCOM_SETTINGS = ['theme', 'layout', 'hideEventTypeDetails'] as const;
export type CalcomSetting = (typeof CALCOM_SETTINGS)[number];
export const CALCOM_THEMES = ['auto', 'light', 'dark'] as const;
export const CALCOM_LAYOUTS = ['month_view', 'week_view', 'column_view'] as const;
const CALCOM_VALUES: Record<CalcomSetting, readonly string[]> = {
  theme: CALCOM_THEMES,
  layout: CALCOM_LAYOUTS,
  hideEventTypeDetails: ['true']
};
/**
 * Pages of Cal.com's that book nothing, where a booking link has its owner's name: its app's own routes (the folders
 * of its web app, and the addresses it rewrites) and its site's.
 */
export const CALCOM_RESERVED = (
  '404 500 _trpc about api apps auth availability blog booking booking-successful bookings cache cancel careers ' +
  'changelog connect-and-join customers d docs download e2e embed enterprise event-types events features forms ' +
  'getting-started help icons insights integrations links login logout maintenance members more oauth onboarding org ' +
  'payment pricing privacy refer reschedule router routing routing-forms security settings sign-in sign-up signin ' +
  'signup success support teams terms upgrade video workflows embed.js'
).split(' ');
const CALCOM_RESERVED_SET = new Set(CALCOM_RESERVED);
/**
 * One name in a booking link's path, as Cal.com's slugs keep them: letters and digits of any script, with "_", ".", "~"
 * and "-", and at least one letter or digit; "+" joins people into a group booking, so it never starts, ends or doubles one.
 */
export const CALCOM_NAME = /^(?!\+|.*\+$|.*\+\+)(?=.*[\p{L}\p{N}])[\p{L}\p{M}\p{N}_.~+-]+$/u;
/** Whether a name (as a person reads it) can be one in a booking link's path: never "." or "..", nor anything escaped. */
const calcomName = (name: string): boolean => CALCOM_NAME.test(name) && name !== '.' && name !== '..';
/**
 * Whether one segment of an address's path, as the URL parser writes it, is a name of a booking link: escaped only where
 * the parser escapes a letter beyond ASCII, never a character written plainly.
 */
function calcomSegment(segment: string): boolean {
  if (/%[0-7]/.test(segment)) return false;
  try {
    return calcomName(decodeURIComponent(segment));
  } catch {
    return false;
  }
}
const CALCOM_CODE_REFUSED =
  'This Cal.com code is more than its inline embed. Paste your booking link instead, such as cal.com/your-name/30min.';
const CALCOM_PAGE_REFUSED = 'This isn’t a Cal.com booking page. Paste your booking link, such as cal.com/your-name/30min.';

/**
 * A Cal.com address's query as it is stored: each setting the frame takes written once, in a fixed order, where it has a
 * value Cal.com knows and says one thing; everything else dropped, since the frame would pass it on to Cal.com's own
 * page (where `preload=true`, say, keeps the calendar from ever showing).
 */
function calcomQuery(search: string): string {
  const values = new Map<string, string[]>();
  for (const piece of search.slice(1).split('&')) {
    if (!piece) continue;
    const [entry] = new URLSearchParams(`&${piece}`);
    const [key, value] = entry ?? ['', ''];
    if ((CALCOM_SETTINGS as readonly string[]).includes(key)) values.set(key, [...(values.get(key) ?? []), value]);
  }
  const kept: string[] = [];
  for (const key of CALCOM_SETTINGS) {
    const seen = values.get(key) ?? [];
    if (seen[0] && CALCOM_VALUES[key].includes(seen[0]) && seen.every((v) => v === seen[0])) kept.push(`${key}=${seen[0]}`);
  }
  return kept.length ? `?${kept.join('&')}` : '';
}

/**
 * The stored address (on app.cal.com) for a Cal.com booking link on cal.com or app.cal.com (a person's page or one of their events, a
 * team's or one of its events, or the frame Cal.com's embed makes of one); null for any other page of Cal.com's, and
 * undefined for another site's address. The site's copy (embedJs) reads Cal.com the same way.
 */
function calcomAddress(u: URL): string | null | undefined {
  if (!/(?:^|\.)cal\.com$/.test(u.hostname)) return undefined;
  if (!CALCOM_HOSTS.has(u.hostname)) return null;
  const parts = u.pathname.replace(/^\/|\/$/g, '').split('/');
  const team = parts[0] === 'team';
  // The frame Cal.com's embed makes shows the booking page before it. Its script always marks the frame's address with
  // the embed it makes, so an address without that mark is the page it names, an event called "embed" included, and a
  // stored address reads back as itself; one with a name too many can only be a frame.
  const framed = u.searchParams.has('embed') || u.searchParams.has('embedType') || parts.length > (team ? 3 : 2);
  if (parts.length > 1 && parts[parts.length - 1] === 'embed' && framed) parts.pop();
  const names = team ? parts.slice(1) : parts;
  if (names.length < 1 || names.length > 2 || (!team && CALCOM_RESERVED_SET.has(parts[0].toLowerCase()))) return null;
  if (!names.every(calcomSegment)) return null;
  return `https://app.cal.com/${parts.join('/')}${calcomQuery(u.search)}`;
}

/**
 * Cal.com's inline embed code as its Embed dialog writes it: its empty box, then one script, with comments around them.
 * A comment ends where a browser ends it, at its first "-->" or "--!>" (or at once, as "<!-->" and "<!--->" do), so
 * nothing between two comments passes for one,
 * and reading never backtracks.
 */
export const CALCOM_CODE =
  /^(?:<!--(?:-?>|(?!-?>)(?:(?!--!?>)[\s\S])*-->)\s*)*<div(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>\s*<\/div\s*>\s*(?:<!--(?:-?>|(?!-?>)(?:(?!--!?>)[\s\S])*-->)\s*)*<script(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>([^<]*)<\/script\s*>\s*(?:<!--(?:-?>|(?!-?>)(?:(?!--!?>)[\s\S])*-->)\s*)*$/i;
/** A script in code, with its attributes and what is written inside it. */
export const CALCOM_SCRIPTS = /<script(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi;
/** What makes a script Cal.com's: a call to its embed, or its embed script's address. */
export const CALCOM_MENTION = /\bCal\s*(?:\.\s*ns\s*(?:\.\s*[A-Za-z_$][\w$]*|\[[^\]]*\]))?\s*\(|cal\.com\/embed\/embed\.js/;
/**
 * The loaders Cal.com's code starts with, as its Embed dialog has written them (the latest first), the address of its
 * embed script left out: only the text is compared, and none of it ever runs.
 */
const CALCOM_LOADER_TEXTS = [
  '(function (C, A, L) { let p = function (a, ar) { a.q.push(ar); }; let d = C.document; C.Cal = C.Cal || function () { let cal = C.Cal; let ar = arguments; if (!cal.loaded) { cal.ns = {}; cal.q = cal.q || []; d.head.appendChild(d.createElement("script")).src = A; cal.loaded = true; } if (ar[0] === L) { const api = function () { p(api, arguments); }; const namespace = ar[1]; api.q = api.q || []; if(typeof namespace === "string"){cal.ns[namespace] = cal.ns[namespace] || api;p(cal.ns[namespace], ar);p(cal, ["initNamespace", namespace]);} else p(cal, ar); return;} p(cal, ar); }; })(window, EMBED_JS, "init");',
  '(function (C, A, L) { let p = function (a, ar) { a.q.push(ar); }; let d = C.document; C.Cal = C.Cal || function () { let cal = C.Cal; let ar = arguments; if (!cal.loaded) { cal.ns = {}; cal.q = cal.q || []; d.head.appendChild(d.createElement("script")).src = A; cal.loaded = true; } if (ar[0] === L) { const api = function () { p(api, arguments); }; const namespace = ar[1]; api.q = api.q || []; typeof namespace === "string" ? (cal.ns[namespace] = api) && p(api, ar) : p(cal, ar); return; } p(cal, ar); }; })(window, EMBED_JS, "init");'
];
/**
 * The loaders as one pattern, matched at the code's start: token for token, with any space between tokens (a pasted
 * line break becomes a space), and some between two words. The site's copy (embedJs) uses the same pattern.
 */
export const CALCOM_LOADER = `^\\s*(?:${CALCOM_LOADER_TEXTS.map((text) => {
  const tokens = text.match(/[A-Za-z_$][\w$]*|"[^"]*"|\S/g) ?? [];
  const word = (t: string) => /^[\w$]/.test(t);
  return tokens
    .map(
      (t, n) =>
        (n && word(t) && word(tokens[n - 1]) ? '\\s+' : n ? '\\s*' : '') +
        (t === 'EMBED_JS' ? '"https://(?:app\\.)?cal\\.com/embed/embed\\.js"' : t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    )
    .join('');
}).join('|')})`;
const CALCOM_LOADER_PATTERN = new RegExp(CALCOM_LOADER);

/** A literal value in Cal.com's code: its calls' settings are data, so anything that would compute one is refused. */
type CalcomValue = string | number | boolean | null | CalcomValue[] | Map<string, CalcomValue>;
/** One token of the code after its loader: a quoted string, a name, a number, or punctuation. */
export const CALCOM_TOKEN =
  /\s*(?:("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|([A-Za-z_$][\w$]*)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([()[\]{},;:.]))/y;
const JS_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\', '/': '/' };

/** A quoted string's text, or null for an escape that is none of a plain string's. */
function jsString(quoted: string): string | null {
  let ok = true;
  const text = quoted.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (_, e: string) => {
    if (e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (Object.hasOwn(JS_ESCAPES, e)) return JS_ESCAPES[e];
    ok = false;
    return '';
  });
  return ok ? text : null;
}

/**
 * The calls in Cal.com's code after its loader (`Cal(…)`, `Cal.ns.name(…)` or `Cal.ns["name"](…)`), each with its
 * namespace and its arguments as literal data, or null for code that is anything else: an expression, a function, a
 * variable, a repeated key or another statement.
 */
function calcomCalls(code: string): Array<{ ns: string | null; args: CalcomValue[] }> | null {
  const tokens: Array<[kind: 's' | 'id' | 'n' | 'p', text: string]> = [];
  for (let at = 0; code.slice(at).trim();) {
    CALCOM_TOKEN.lastIndex = at;
    const m = CALCOM_TOKEN.exec(code);
    if (!m) return null;
    at = CALCOM_TOKEN.lastIndex;
    if (m[1] === undefined) tokens.push(m[2] !== undefined ? ['id', m[2]] : m[3] !== undefined ? ['n', m[3]] : ['p', m[4]]);
    else {
      const text = jsString(m[1]);
      if (text === null) return null;
      tokens.push(['s', text]);
    }
  }
  let i = 0;
  const peek = (kind: string, text?: string) => i < tokens.length && tokens[i][0] === kind && (text === undefined || tokens[i][1] === text);
  const take = (kind: string, text?: string): string | null => (peek(kind, text) ? tokens[i++][1] : null);
  /** The values up to a closing mark, each followed by a comma or the mark itself. */
  const list = (close: string, item: () => boolean): boolean => {
    while (take('p', close) === null) {
      if (!item() || (take('p', ',') === null && !peek('p', close))) return false;
    }
    return true;
  };
  const value = (depth: number): { v: CalcomValue } | null => {
    if (depth > 8 || i >= tokens.length) return null;
    const [kind, text] = tokens[i];
    if (kind === 's') return (i++, { v: text });
    if (kind === 'n') return (i++, { v: Number(text) });
    if (kind === 'id')
      return text === 'true' || text === 'false' || text === 'null' ? (i++, { v: text === 'null' ? null : text === 'true' }) : null;
    if (take('p', '[') !== null) {
      const items: CalcomValue[] = [];
      return list(']', () => {
        const item = value(depth + 1);
        return !!item && (items.push(item.v), true);
      })
        ? { v: items }
        : null;
    }
    if (take('p', '{') !== null) {
      const entries = new Map<string, CalcomValue>();
      return list('}', () => {
        const key = take('id') ?? take('s');
        if (key === null || entries.has(key) || take('p', ':') === null) return false;
        const item = value(depth + 1);
        return !!item && (entries.set(key, item.v), true);
      })
        ? { v: entries }
        : null;
    }
    return null;
  };
  const calls: Array<{ ns: string | null; args: CalcomValue[] }> = [];
  while (i < tokens.length) {
    if (take('p', ';') !== null) continue;
    if (take('id', 'Cal') === null) return null;
    let ns: string | null = null;
    if (take('p', '.') !== null) {
      if (take('id', 'ns') === null) return null;
      ns = take('p', '.') !== null ? take('id') : take('p', '[') !== null ? take('s') : null;
      if (ns === null || (tokens[i - 1][0] === 's' && take('p', ']') === null)) return null;
    }
    if (take('p', '(') === null) return null;
    const args: CalcomValue[] = [];
    if (
      !list(')', () => {
        const arg = value(0);
        return !!arg && (args.push(arg.v), true);
      })
    )
      return null;
    calls.push({ ns, args });
  }
  return calls;
}

/**
 * The settings a call of Cal.com's code gives, each where it has a value the frame knows; a switch it turns off is
 * written as empty.
 */
function calcomSettingsOf(from: Map<string, CalcomValue>, into: Map<string, string>): void {
  for (const key of CALCOM_SETTINGS) {
    const v = from.get(key);
    const text = typeof v === 'boolean' ? String(v) : v;
    if (typeof text === 'string' && CALCOM_VALUES[key].includes(text)) into.set(key, text);
    else if (key === 'hideEventTypeDetails' && text === 'false') into.set(key, '');
  }
}

/**
 * The booking link Cal.com's inline embed code names, with the settings it gives (its calLink, and the theme, layout
 * and hidden event details of its config and ui calls, the ui call's winning); why code of Cal.com's can't be read; or
 * null for code that is none of Cal.com's. The code is read as data and never run: its loader must be one Cal.com
 * writes, its calls the init, inline and ui calls of one namespace with literal arguments, and its inline call must
 * mount into its own box. Anything else is refused, never shown as a widget. The site’s copy (embedJs) reads it the same.
 */
function calcomSnippet(raw: string): { url: string } | { error: string } | null {
  const code = raw.trim();
  if (!code.startsWith('<') || ![...code.matchAll(CALCOM_SCRIPTS)].some(([, attrs, body]) => CALCOM_MENTION.test(attrs + body)))
    return null;
  const refused = { error: CALCOM_CODE_REFUSED };
  const shape = CALCOM_CODE.exec(code);
  if (!shape) return refused;
  const [, box, script, body] = shape;
  const boxAttrs = calcomAttributes(box, ['id', 'style', 'class']);
  const scriptAttrs = calcomAttributes(script, ['type']);
  const id = boxAttrs?.get('id');
  if (!id || !scriptAttrs || !['', 'text/javascript'].includes((scriptAttrs.get('type') ?? '').toLowerCase())) return refused;
  const loader = CALCOM_LOADER_PATTERN.exec(body);
  const calls = calcomCalls(body.slice(loader ? loader[0].length : 0));
  if (!calls?.length) return refused;
  const [init, ...rest] = calls;
  // Cal("init", [namespace], [{ origin }]): the namespace every other call names.
  const named = typeof init.args[1] === 'string';
  const ns = named ? (init.args[1] as string) : '';
  const options = init.args[named ? 2 : 1];
  if (init.ns !== null || init.args[0] !== 'init' || init.args.length > (named ? 3 : 2)) return refused;
  if (options !== undefined) {
    const origin = options instanceof Map ? options.get('origin') : null;
    if (origin !== undefined && (typeof origin !== 'string' || !/^https:\/\/(?:app\.)?cal\.com\/?$/.test(origin))) return refused;
  }
  let calLink: string | null = null;
  const config = new Map<string, string>();
  const ui = new Map<string, string>();
  for (const call of rest) {
    const [method, arg, ...extra] = call.args;
    if ((call.ns ?? '') !== ns || extra.length || !(arg instanceof Map)) return refused;
    if (method === 'ui') calcomSettingsOf(arg, ui);
    else if (method === 'inline' && calLink === null) {
      const link = arg.get('calLink');
      const settings = arg.get('config');
      if (typeof link !== 'string' || arg.get('elementOrSelector') !== `#${id}` || (settings !== undefined && !(settings instanceof Map)))
        return refused;
      calLink = link;
      if (settings) calcomSettingsOf(settings, config);
    } else return refused;
  }
  if (calLink === null) return refused;
  if (!calLink.split('/').every(calcomName)) return { error: CALCOM_PAGE_REFUSED };
  // A ui call reaches the frame after it is made, so what it says wins; its "false" turns a switch off.
  for (const [key, value] of ui) {
    if (value) config.set(key, value);
    else config.delete(key);
  }
  const settings = [...config].filter(([, v]) => v).map(([k, v]) => `${k}=${v}`);
  return { url: `https://app.cal.com/${calLink}${settings.length ? `?${settings.join('&')}` : ''}` };
}

/** A tag's attributes, each once and each one `allowed`, by name; null for any other. */
function calcomAttributes(raw: string, allowed: readonly string[]): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const m of raw.matchAll(ATTRIBUTE)) {
    const name = m[1].toLowerCase();
    if (!allowed.includes(name) || out.has(name)) return null;
    out.set(name, decode(m[2] ?? m[3] ?? m[4] ?? '').trim());
  }
  return out;
}

/**
 * The stored Cal.com booking link a paste names, with its settings, or null for anything that is none, and for one too
 * long to be read again once stored.
 */
export function calcomLink(raw: unknown): string | null {
  const source = parseEmbedUrl(raw);
  return source && !source.widget && source.host === 'app.cal.com' && source.src.length <= MAX_URL ? source.src : null;
}

/**
 * A Cal.com booking link with one of its settings given `value`, or left to Cal.com's own where `value` is empty; a
 * value Cal.com doesn't know changes nothing.
 */
export function withCalcomSetting(src: string, key: CalcomSetting, value: string): string {
  if (value && !CALCOM_VALUES[key].includes(value)) return src;
  const u = new URL(src);
  const params = new URLSearchParams(u.search);
  if (value) params.set(key, value);
  else params.delete(key);
  const next = calcomAddress(new URL(`${u.origin}${u.pathname}?${params}`));
  return next && next.length <= MAX_URL ? next : src;
}

/** The content a paste names, or null for anything an embed cannot show. */
export function parseEmbedUrl(raw: unknown, presets: readonly BookingPreset[] = BOOKING_PRESETS): EmbedSource | null {
  const check = checkEmbedUrl(raw, presets);
  return check.status === 'ok' ? check.source : null;
}

/**
 * The frame's size as the placement chose it: its aspect ratio, or for `fixed` its height in pixels within the allowed
 * range. Custom properties, which a spacer inside the frame reads, so a height or shape set on the frame itself wins.
 */
export function embedFrameStyle(size: unknown, height: unknown): string {
  const ratio = typeof size === 'string' && Object.hasOwn(EMBED_SIZES, size) ? EMBED_SIZES[size] : EMBED_SIZES['16:9'];
  if (ratio) return `--so-embed-ratio: ${ratio}`;
  const n = typeof height === 'number' && Number.isFinite(height) ? Math.round(height) : EMBED_HEIGHT.default;
  return `--so-embed-height: ${Math.min(EMBED_HEIGHT.max, Math.max(EMBED_HEIGHT.min, n))}px`;
}

/** What the inspector says at an embed's fields: an error replaces the field's description, a hint adds to what it says. */
export type EmbedFieldNotes = Partial<Record<'url' | 'title', { hint?: string; error?: string }>>;

/** Sites named in a sentence: "a.com", "a.com and b.com", "a.com, b.com and c.com". */
export const listHosts = (hosts: readonly string[]): string =>
  hosts.length < 2 ? (hosts[0] ?? '') : `${hosts.slice(0, -1).join(', ')} and ${hosts[hosts.length - 1]}`;

/**
 * The inspector's word on an embed: whether its address is content it can show, where it loads from, and its title. A
 * booking calendar says it is one, and suggests a title that says so.
 */
export function embedFieldNotes(props: Record<string, unknown>, presets: readonly BookingPreset[] = BOOKING_PRESETS): EmbedFieldNotes {
  const check = checkEmbedUrl(props.url, presets);
  if (check.status === 'empty') return {};
  if (check.status === 'unsupported') return { url: { error: `${check.message} Visitors see nothing here until then.` } };
  const host = check.source.host;
  const when = props.clickToLoad === false ? 'as the page opens' : 'only when they press Show';
  const widget = check.source.widget;
  const booking = check.source.booking ? presets.find((p) => p.id === check.source.booking) : undefined;
  const notes: EmbedFieldNotes = {
    url: {
      hint: widget
        ? `A widget that loads from ${listHosts(widget.hosts)}. Visitors’ browsers run them ${when}, once visitors accept if your site asks for their consent. The editor never runs them: see the widget on your published site.`
        : booking
          ? `A ${booking.name} booking calendar. Visitors’ browsers load it from ${host} ${when}, once visitors accept if your site asks for their consent. The editor never loads it: see it on your published site.`
          : `Content from ${host}. Visitors’ browsers load it from ${host} ${when}. The editor never loads it: see it on your published site.`
    }
  };
  if (typeof props.title !== 'string' || !props.title.replace(BLANK_TITLE, ''))
    notes.title = {
      error: `Add a title that says what this is, such as “${booking?.title ?? 'Book a consultation'}”. Without one, screen readers announce only “Content from ${host}”.`
    };
  return notes;
}

/** The theme's embeds: the Embed section and the Compact embed block, which show the same frame. */
export const isEmbedContract = (componentId: string | undefined): boolean => componentId === 'media.embed' || componentId === 'block.embed';

/**
 * Whether a copy's code still hands the named props, as they are, to every place it draws the tag (`<EmbedFrame {size}
 * {height} />`), and draws it at least once. A copy that sets one of them itself, or no longer draws the tag, reads its
 * props in its own way, so its Content keeps every field.
 */
export function passesProps(source: string | undefined, tag: string, props: string[]): boolean {
  const tags = (source ?? '').match(new RegExp(`<${tag}(?=[\\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g')) ?? [];
  return tags.length > 0 && tags.every((t) => props.every((p) => t.includes(`{${p}}`) && !new RegExp(`[\\s{]${p}\\s*=`).test(t)));
}

/**
 * The embed properties its Content leaves out: the height, while the frame keeps an aspect ratio, since only a fixed
 * height reads it (embedFrameStyle). The height keeps its value for a switch back, and a shape bound to data, only
 * known where the page renders, leaves it in.
 */
export function embedHiddenProps(def: ComponentDefinition | undefined, props: Record<string, unknown>): string[] {
  // The theme's embed, or a copy of it made unique (its provenance names the embed), with the shape and height it
  // passes to the frame.
  if (
    !def ||
    !(
      isEmbedContract(def.componentId) ||
      (isEmbedContract(def.provenance?.componentId) && passesProps(def.source, 'EmbedFrame', ['size', 'height']))
    )
  )
    return [];
  if (def.properties.size?.type !== 'enum' || def.properties.height?.type !== 'number') return [];
  const size = props.size ?? def.properties.size.default;
  if (isBinding(size)) return [];
  const ratio = typeof size === 'string' && Object.hasOwn(EMBED_SIZES, size) ? EMBED_SIZES[size] : EMBED_SIZES['16:9'];
  return ratio ? ['height'] : [];
}

/**
 * The placement defaults a booking calendar takes in one step, or null where there is nothing to offer: a fixed height
 * its preset names, in place of an aspect ratio that crops its month and times. Offered only for a literal address a
 * preset recognises, on the theme's embed (or a copy that passes its size and height to the frame), with a fixed size to
 * choose and neither setting bound to data, while the placement keeps an aspect ratio: a fixed height already chosen is
 * the author's.
 */
export function embedBookingDefaults(
  def: ComponentDefinition | undefined,
  props: Record<string, unknown>,
  presets: readonly BookingPreset[] = BOOKING_PRESETS
): { size: 'fixed'; height: number; preset: BookingPreset } | null {
  if (!def || isBinding(props.url) || isBinding(props.size) || isBinding(props.height)) return null;
  const size = def.properties.size;
  if (size?.type !== 'enum' || def.properties.height?.type !== 'number' || !size.options.some((o) => o?.value === 'fixed')) return null;
  // The height field shows only where the frame reads it (embedHiddenProps), which a fixed size makes so.
  if (!embedHiddenProps(def, props).includes('height')) return null;
  const source = parseEmbedUrl(props.url ?? def.properties.url?.default, presets);
  const preset = source?.booking ? presets.find((p) => p.id === source.booking) : undefined;
  if (!preset) return null;
  return { size: 'fixed', height: Math.min(EMBED_HEIGHT.max, Math.max(EMBED_HEIGHT.min, Math.round(preset.height))), preset };
}

/** The one edit that gives a placement a booking calendar's height (embedBookingDefaults): its fixed size and height together. */
export const embedBookingOps = (owner: OwnerRef, nodeId: string, defaults: { size: 'fixed'; height: number }): EditOperation[] => [
  { type: 'instance.setProp', owner, nodeId, prop: 'size', value: defaults.size },
  { type: 'instance.setProp', owner, nodeId, prop: 'height', value: defaults.height }
];
