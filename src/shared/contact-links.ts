import type { LinkValue } from './types';

/**
 * Visible contact text (an email address or a phone number) and the link that opens it. When the two agree, an
 * edit to the text carries the link along. Text that is not an address or a number ("Call reception") is a
 * deliberate label: it never moves the link and never counts as a mismatch.
 */

/** An email address, or a phone number as the digits a tel: link dials (with its leading + kept, and `alt`, the
 *  other reading of a bracketed "(0)"). */
export type Contact = { kind: 'email'; address: string } | { kind: 'tel'; digits: string; alt?: string };

const EMAIL = /^[^\s@<>()[\]\\,;:"?]+@[^\s@<>()[\]\\,;:"?]+\.[^\s@<>()[\]\\,;:"?]+$/;
/**
 * A number as people write it on one line: an optional +, then digits with spaces (non-breaking ones too),
 * brackets, dots, hyphens or slashes.
 */
const PHONE = /^\+?[0-9(][0-9 \u00a0\u2007\u2009\u202f().\-/\u2010\u2011]*$/;
/** Fewer digits is a short code or not a number at all ("9 – 5"), which stays a label. */
const MIN_DIGITS = 7;
const MAX_DIGITS = 15;

/** Countries whose numbers keep their leading 0 when dialled from abroad: "+39 (0)6 …" dials the zero. */
const KEEPS_ZERO = /^\+(39|378|225)/;

/** A number's digits and its leading +, as written. */
const dial = (t: string) => t.replace(/[^+0-9]/g, '');
const digitCount = (t: string) => (t.match(/[0-9]/g) ?? []).length;
/** A bracketed trunk zero, written straight after an international number's country code ("+44 (0)20 …"). */
const TRUNK_ZERO = /^(\s*\+\s*\d{1,3})[\s\u00a0\u2007\u2009\u202f.\-/\u2010\u2011]*\(\s*0\s*\)/;
/** A number as written, without the bracketed trunk zero after its country code. */
const withoutTrunk = (t: string) => t.replace(TRUNK_ZERO, '$1 ');

/**
 * The dial string the generator writes into a tel: link: the digits and a leading +, without the bracketed trunk
 * zero an international number leaves out from abroad ("+27 (0)21 555-0100" dials +27215550100), except where
 * numbers keep it ("+39 (0)6 …").
 */
export function dialString(target: string): string {
  const kept = dial(target);
  if (KEEPS_ZERO.test(kept)) return kept;
  const m = TRUNK_ZERO.exec(target);
  // A country code and its trunk zero with no number after them ("+358 (0)") dial nothing.
  return m && !/\d/.test(target.slice(m[0].length)) ? '' : dial(withoutTrunk(target));
}

/**
 * Whether text lists two numbers around a slash ("021 555 0142 / 082 555 0199", "0215550142/0825550199"). A slash
 * inside one number ("030/1234567", "+49 (0) 6221 / 1234567") leaves a short area code before it: once a country
 * code and bracketed trunk zero are set aside, each side of two numbers still has the digits of a whole number
 * (`minDigits` of them).
 */
export function listsTwoNumbers(text: string, minDigits = MIN_DIGITS): boolean {
  const whole = (part: string) => digitCount(part.replace(/^\s*\+\s*\d{1,3}/, '').replace(/\(\s*0\s*\)/g, '')) >= minDigits;
  return text.split('/').filter(whole).length > 1;
}

/** A number in visible text, or as a link's target dials it (`asDialled`: exactly as the generator writes it). */
function phone(text: string, asDialled = false): Contact | null {
  const t = text.trim();
  if (!PHONE.test(t)) return null;
  // "021 555 0142 / 082 555 0199" is two numbers, which no one link dials; "030/1234567" is one.
  if (listsTwoNumbers(t)) return null;
  const kept = dial(t);
  const count = kept.length - (kept.startsWith('+') ? 1 : 0);
  if (count < MIN_DIGITS || count > MAX_DIGITS) return null;
  if (asDialled) return { kind: 'tel', digits: dialString(t) };
  const dropped = dial(withoutTrunk(t));
  if (!t.startsWith('+') || dropped === kept) return { kind: 'tel', digits: kept };
  // The bracketed trunk zero in "+44 (0)20 …" is left out from abroad, except where numbers keep it.
  return KEEPS_ZERO.test(kept) ? { kind: 'tel', digits: kept, alt: dropped } : { kind: 'tel', digits: dropped, alt: kept };
}

/** A run of text that may be a number: a +, a digit or an opening bracket, then what a number is written with. */
const NUMBER_RUN = /(?<![\p{L}\p{N}_+])\+?[0-9(][0-9 \u00a0\u2007\u2009\u202f().\-/\u2010-\u2013\uff0d]*/gu;

/** One number in a label's words: where it is (`end` exclusive), as written, and what it dials (null: too long to be one). */
export interface NumberSpan {
  start: number;
  end: number;
  text: string;
  contact: Contact | null;
}

/**
 * A date written with digits ("2026-12-14", "14.12.2026", "14/12/26"), which reads as a run of digits but is no number.
 * Its month and day are ones a calendar has, so "12-34-5678" is a number. A time's hour after it ("2026-12-14 09" of
 * "09:00", "9am") is the date's too, but only where its minutes or am, pm or h follow (DATE_AT).
 */
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
const MONTH = '(?:0?[1-9]|1[0-2])';
/** A date's separator: a hyphen or a typeset dash, a stop or a slash. */
const SEP = '[-./\\u2010-\\u2013\\uff0d]';
const DATE = new RegExp(
  `^(?:\\d{4}${SEP}${MONTH}${SEP}${DAY}|${DAY}${SEP}${MONTH}${SEP}(?:\\d{4}|\\d{2})|${MONTH}${SEP}${DAY}${SEP}(?:\\d{4}|\\d{2}))$`
);
const DATE_AT = new RegExp(`${DATE.source.slice(0, -1)}\\s+\\d{1,2}$`);

/**
 * The numbers words show among other words ("Call +49 30/1234567 today"): each run of at least `minDigits` digits (seven,
 * unless a shorter number is looked for), without the spaces, stops and brackets around it, and two numbers around a
 * slash as two. A date is words. A run with more digits than a number has is still listed, with no contact, so words
 * that show it never count as showing one number.
 */
export function numbersInText(text: unknown, minDigits = MIN_DIGITS): NumberSpan[] {
  if (typeof text !== 'string') return [];
  const out: NumberSpan[] = [];
  const add = (start: number, raw: string) => {
    let a = 0;
    let b = raw.length;
    // A bracket opened before the number and never closed in it, and whatever trails its last digit, stay words.
    for (;;) {
      while (b > a && !/[0-9)]/.test(raw[b - 1])) b--;
      while (a < b && !/[0-9+(]/.test(raw[a])) a++;
      const run = raw.slice(a, b);
      const open = (run.match(/\(/g) ?? []).length;
      const close = (run.match(/\)/g) ?? []).length;
      if (close > open && raw[b - 1] === ')') b--;
      else if (open > close && raw[a] === '(') a++;
      // Brackets around the whole number ("(+49 30/1234567)") are the words', not the number's.
      else if (raw[a] === '(' && raw[b - 1] === ')' && open === 1 && close === 1) {
        a++;
        b--;
      } else break;
    }
    // A bracketed note after the number's digits ("+1 555 0134 (24/7)") is words: a number's brackets come before
    // its last digits.
    const note = /\s*\([^()]*\)$/.exec(raw.slice(a, b));
    // A note holds few digits; a bracketed number after other digits ("24/7 (020 7946 0018)") is a number.
    if (note && digitCount(note[0]) < 5 && digitCount(raw.slice(a, b - note[0].length)) >= 3) b -= note[0].length;
    const t = raw.slice(a, b);
    const end = start + b;
    if (
      digitCount(t) < minDigits ||
      DATE.test(t) ||
      (DATE_AT.test(t) && /^(?::\d\d|\s?(?:[ap]\.?m\.?|h)(?![\p{L}\p{N}]))/iu.test(text.slice(end)))
    )
      return;
    // A typeset dash reads as a hyphen, so the number compares with a link as a plain one does.
    out.push({ start: start + a, end: start + b, text: t, contact: phone(t.replace(/[\u2012\u2013\uff0d]/g, '-')) });
  };
  for (const m of text.matchAll(NUMBER_RUN)) {
    // Among words, a slash between six digits or more on each side is two numbers ("030 123456 / 116117"); an area
    // code before one ("06221/54321", "033201/12345") is shorter.
    if (!listsTwoNumbers(m[0], 6)) {
      add(m.index, m[0]);
      continue;
    }
    let at = m.index;
    for (const part of m[0].split('/')) {
      add(at, part);
      at += part.length + 1;
    }
  }
  return out;
}

/** What may stand between the digits of a number as written: spaces (non-breaking ones too), brackets, stops, dashes, slashes. */
const GAP = '[\\s\\u00a0\\u2007\\u2009\\u202f().\\-/\\u2010-\\u2013\\uff0d]*';

/**
 * Where words show `value`, a number as Site details has it, among others ("Call +49 30/1234567 today"): its digits in
 * order, spaced in any way, once, with no other digit left in the words ("or 911", a second number, a year, hours).
 * Null when it isn't there, or the words could show more than it. The words around it are never part of it.
 */
export function numberAt(text: unknown, value: string): { start: number; end: number } | null {
  if (typeof text !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  // Fewer digits may as well be a year or a quantity ("the 2026 intake").
  if (digits.length < 5) return null;
  const plus = /^\s*\+/.test(value) ? `\\+${GAP}` : '';
  // A digit joined on by one separator ("+49 30/1234567-89") makes a longer number, which isn't this one.
  const joined = '[\\s\\u00a0]*[.\\-/\\u2010-\\u2014]?[\\s\\u00a0]*';
  // Before it, digits with brackets or separators between (a country code, "+44 (0)20 …") make it part of a longer one.
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}_+]|\\p{N}[\\s\\u00a0.\\-/\\u2010-\\u2014()]*|\\+[\\s\\u00a0]*)${plus}${[...digits].join(GAP)}(?!${joined}\\p{N}|[\\p{L}_])`,
    'gu'
  );
  const found = [...text.matchAll(re)];
  if (found.length !== 1) return null;
  let start = found[0].index;
  let end = start + found[0][0].length;
  // A bracket the number closes or opens ("(202) 555-0142") is the number's too.
  const run = found[0][0];
  const opened = (run.match(/\(/g) ?? []).length - (run.match(/\)/g) ?? []).length;
  const before = /\(\s*$/.exec(text.slice(0, start));
  const after = /^\s*\)/.exec(text.slice(end));
  if (opened < 0 && before) start = before.index;
  else if (opened > 0 && after) end += after[0].length;
  // The number stands on its own: words, brackets or punctuation around it, never an address or a + it leaves out
  // ("555-0142@example.org", "+(1) 202 …").
  if (start > 0 && !/[\s\u00a0([:"'\u2018\u201c\u00ab]/.test(text[start - 1])) return null;
  if (/\+[\s\u00a0(]*$/.test(text.slice(0, start))) return null;
  if (end < text.length && !/^(?:[\s\u00a0,;:!?)\]"'\u2019\u201d\u00bb]|\.(?:\s|$))/.test(text.slice(end))) return null;
  // Nor a mailbox's name ("555-0142"@example.org), nor a date the site's number happens to be written as.
  if (/^["'\u2019\u201d]?@/.test(text.slice(end)) || DATE.test(text.slice(start, end).trim())) return null;
  // Any other digit may be part of another number, in whatever form ("or 01.42.68.53.00", "24/7"): the words are then
  // the author's to change, and a mismatch left is flagged.
  return /\p{N}/u.test(text.slice(0, start) + text.slice(end)) ? null : { start, end };
}

/** The address or number visible text shows, or null when the text is a label rather than an address or number. */
export function contactInText(text: unknown): Contact | null {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (EMAIL.test(t)) return { kind: 'email', address: t };
  return phone(t);
}

/** What two contacts are compared by: an address as written, lowercased, or a number as every digit it dials. */
export const contactKey = (c: Contact): string => (c.kind === 'email' ? c.address.toLowerCase() : c.digits.replace(/\D/g, ''));

/** The address or number an email or phone link opens. An email link's ?subject= is not part of the address. */
export function contactInLink(link: unknown): Contact | null {
  const l = link as Partial<LinkValue> | null | undefined;
  if (!l || typeof l !== 'object' || typeof l.target !== 'string') return null;
  if (l.type === 'email') {
    const address = l.target.split('?')[0].trim();
    return EMAIL.test(address) ? { kind: 'email', address } : null;
  }
  return l.type === 'tel' ? phone(l.target, true) : null;
}

/** A number written for home, without the trunk zeros an international number drops. */
const national = (digits: string) => digits.replace(/^0+/, '');

/**
 * The codes that turn a number written for home into the same number written internationally: "+1" for
 * "(202) 555-0142" and "+12025550142", "+44" for "020 7946 0018" and "+442079460018", "+1202" for a local
 * "555-0142", and just "+" for a number that already carries its country code ("1 (202) 555-0142",
 * "0044 20 7946 0018"). Null when the two are not one number written two ways: the number at home must be at
 * least seven digits, so a different number that merely ends the same way is too unlikely to matter.
 */
function countryCode(international: string, local: string): string | null {
  if (!international.startsWith('+') || local.startsWith('+')) return null;
  const home = national(local);
  const full = international.slice(1);
  if (home.length < MIN_DIGITS || !full.endsWith(home)) return null;
  return `+${full.slice(0, full.length - home.length)}`;
}

/** Whether two contacts are the same address or number, however each is written. */
export function sameContact(a: Contact, b: Contact): boolean {
  if (a.kind === 'email' && b.kind === 'email') return a.address.toLowerCase() === b.address.toLowerCase();
  if (a.kind !== 'tel' || b.kind !== 'tel') return false;
  const same = (x: string, y: string) => x === y || countryCode(x, y) !== null || countryCode(y, x) !== null;
  return [a.digits, a.alt].some((x) => x && [b.digits, b.alt].some((y) => y && same(x, y)));
}

/** Text that starts with the linked number and goes on (an extension, a second number) still shows that number. */
function extendsLink(shown: Contact, opens: Contact): boolean {
  if (shown.kind !== 'tel' || opens.kind !== 'tel') return false;
  for (let k = shown.digits.length - 1; k >= MIN_DIGITS; k--)
    if (sameContact({ kind: 'tel', digits: shown.digits.slice(0, k) }, opens)) return true;
  return false;
}

/** An email link's ?subject=…, kept as a valid target: what an older document stored raw (a space, an @) is escaped. */
const queryOf = (target: string) => {
  const q = target.indexOf('?');
  return q < 0 ? '' : target.slice(q).replace(/[\s@<>"]/g, (c) => encodeURIComponent(c));
};

/**
 * The link that opens `shown`, keeping what the current link adds: its options (a new tab), an email link's
 * subject, and the codes a phone link added to the number written for home the text showed before (`was`, when
 * it matched the link).
 */
function linkTo(shown: Contact, link: LinkValue, was?: Contact): LinkValue {
  const { anchor: _anchor, ...rest } = link;
  void _anchor;
  if (shown.kind === 'email')
    return { ...rest, type: 'email', target: shown.address + (link.type === 'email' ? queryOf(link.target) : '') };
  const opens = contactInLink(link);
  const tel = (target: string): LinkValue => ({ ...rest, type: 'tel', target });
  if (was?.kind !== 'tel' || opens?.kind !== 'tel') return tel(shown.digits);
  if (shown.alt && was.alt && opens.digits === was.alt) return tel(shown.alt);
  // A number with its own + or 00 says how to dial it; one written for home takes the codes the link added, when
  // it is the same shape of number (a shorter one may have lost its area code).
  if (/^(\+|00)/.test(shown.digits)) return tel(shown.digits);
  const code = countryCode(opens.digits, was.digits);
  return tel(code && national(shown.digits).length === national(was.digits).length ? code + national(shown.digits) : shown.digits);
}

/**
 * Text as a one-line field stores it: its lines joined with spaces (see normalizeScalar). Lines that are each an
 * address or number are a list of them, not one split across lines, and no link opens a list: null.
 */
export function joinedLines(text: unknown): unknown {
  if (typeof text !== 'string' || !text.includes('\n')) return text;
  return text.split('\n').filter((line) => contactInText(line)).length > 1 ? null : text.replace(/\s*\n\s*/g, ' ');
}

/**
 * The link to keep with visible text an edit changed from `before` to `after`, or null to leave the link as it
 * is. The link follows only when `before` showed what it opens and `after` shows an address or number it does
 * not already open; a change of kind (an email edited to a phone number) changes the kind of link too.
 */
export function followText(before: unknown, after: unknown, link: unknown): LinkValue | null {
  const opens = contactInLink(link);
  const was = contactInText(before);
  if (!opens || !was || !sameContact(was, opens)) return null;
  const now = contactInText(after);
  if (!now || sameContact(now, opens) || extendsLink(now, opens)) return null;
  return linkTo(now, link as LinkValue, was);
}

/**
 * Visible text and a link that disagree: both are real addresses or numbers, and not the same one, or a call link's words
 * show numbers none of which it dials. `opens` is what the link opens as a visitor's browser shows it, and `repair` is
 * the link that would open what the text shows (null for words around a number, where the number is only a guess).
 */
export function contactMismatch(
  text: unknown,
  link: unknown
): { kind: Contact['kind']; shown: string; opens: string; repair: LinkValue | null } | null {
  // A short number a link dials (116117) is compared only with words around a number, below.
  const l = link as Partial<LinkValue> | null | undefined;
  const short = l?.type === 'tel' && typeof l.target === 'string' && /^\d{3,6}$/.test(dialString(l.target).replace(/^\+/, ''));
  const opens = contactInLink(link) ?? (short ? ({ kind: 'tel', digits: dialString((l as LinkValue).target) } as Contact) : null);
  if (!opens) return null;
  const opened = opens.kind === 'email' ? `mailto:${opens.address}` : `tel:${opens.digits}`;
  const shown = contactInText(text);
  // A whole number shown beside a short one the link dials: no repair, as the link's number may be the one meant.
  if (shown && short)
    return shown.kind === 'tel' && opens.kind === 'tel' && dialString(String(text)) === opens.digits
      ? null
      : { kind: shown.kind, shown: String(text).trim(), opens: opened, repair: null };
  if (shown) {
    if (sameContact(shown, opens) || extendsLink(shown, opens)) return null;
    return { kind: shown.kind, shown: String(text).trim(), opens: opened, repair: linkTo(shown, link as LinkValue) };
  }
  // A call button's words around a number ("Call +27 21 555 0150"): a mismatch when no number they show is the one the
  // link dials. Which of the words is the number is a guess, so no repair is offered: the author changes one or the other.
  if (opens.kind !== 'tel') return null;
  // Five digits or more, so a short number the site may have ("116117") counts, and a room or an emergency number doesn't.
  const numbers = numbersInText(text, 5);
  const dialled = (n: NumberSpan) =>
    n.contact ? sameContact(n.contact, opens) || extendsLink(n.contact, opens) : dialString(n.text) === opens.digits;
  if (!numbers.length || numbers.some(dialled)) return null;
  // A run too long to be one number ("021 555 0142 082 555 0199") is still numbers the link doesn't dial.
  return { kind: 'tel', shown: String(text).trim(), opens: opened, repair: null };
}
