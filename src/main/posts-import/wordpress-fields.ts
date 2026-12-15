/**
 * A WordPress post's own custom fields (#3879): the scalar values its custom fields plugin (ACF) or its theme keeps in
 * its meta, such as an event's venue, a project's year or a team member's role. The reader keeps each post's that could
 * be one (customFieldsOf); the plan offers each one, typed from what ACF says of it or from the values themselves
 * (custom-fields.ts), and an import the author ticks it for makes it a field of the collection, each entry's value
 * its post's. The reader runs this half, apart from the engine.
 */
import type { LinkValue } from '@shared/types';
import type { MetaRows, PostMeta } from './wordpress-meta';
import { orderedKeys, phpUnserialize, type Obj } from './siteorigin';
import type { WordPressItem } from './wordpress-site';

/** One custom field's value as a post's meta holds it, with what its ACF field says of it, when the export has that. */
export interface SourceField {
  value: string;
  /** Its ACF field's type (`text`, `number`, `true_false`, `date_picker`, `url`...). */
  acf?: string;
  /** Its ACF field's label. */
  label?: string;
  /** The choices its ACF select, radio buttons or button group offers, each stored value with its label (#6205). */
  choices?: AcfChoice[];
  /**
   * Where its web address on the old site goes on the new one (#6136), read as a link in its text is: a post or page of
   * the import (by the `post:` or `page:` key it is read with), or an entry or page the project has. Only a link field
   * takes it; any other keeps `value`.
   */
  link?: LinkValue;
  /** What that link can't carry of the address (a section of a post, say), in plain words. */
  linkNotes?: string[];
  /**
   * The key's further values, when the post keeps it more than once (#6204): what `add_post_meta` added under it again,
   * in WordPress's order after `value`, its first. A list field keeps every one.
   */
  more?: SourceFieldValue[];
  /**
   * When the value is a plain number naming a post or page of the old site by its WordPress ID (#6146), where that one
   * is on the new one, as a link to it by its ID (`/?p=57`) is read: a post or page of the import (by the `post:` or
   * `page:` key it is read with), or an entry or page an earlier import brought. Only a field the author chose to read
   * as links to the posts its values name takes it.
   */
  ref?: LinkValue;
  /** The type of the old site's post or page the value names by its ID (#6146), when the export has it. */
  refType?: string;
}

/** One value of a custom field, read as `SourceField` reads its first. */
export type SourceFieldValue = Pick<SourceField, 'value' | 'link' | 'linkNotes' | 'ref' | 'refType'>;

/** A WordPress post's or page's ID, as a custom field names one by (#6146). */
export const POST_ID = /^[1-9]\d{0,19}$/;

/** A post's custom fields by their meta key. */
export type SourceFields = Record<string, SourceField>;

/** One choice an ACF field offers: the value a post keeps, and the label its editors and visitors saw. */
export interface AcfChoice {
  value: string;
  label: string;
}

/** What an ACF field (an `acf-field` item of the export) says of the values it keeps. */
export interface AcfField {
  type: string;
  label: string;
  /** The one value each post keeps is one of these (#6205): a select of one, radio buttons or a button group. */
  choices?: AcfChoice[];
  /** It is inside another field (a repeater's or a flexible content block's): its values are rows of that one. */
  nested: boolean;
}

/** The longest value kept: as long as a text field can be. */
export const MAX_FIELD_CHARS = 4096;
/** The most custom fields read of one post: a site's own are a handful, a plugin's settings can be hundreds. */
const MAX_POST_FIELDS = 100;

/** A meta key that could be a field of the author's: letters, digits, dashes and underscores, not starting with one of the last two. */
const META_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * Meta keys plugins and themes keep for themselves (SEO settings, page builders' layouts and switches, sharing and
 * layout options), read elsewhere or never content: never offered. WordPress's own and ACF's references start with `_`.
 */
const PLUGIN_KEYS =
  /^(footnotes$|panels_data$|enclosure$|classic-editor-remember$|inline_featured_image$|sharing_disabled$|switch_like_status$|jabber_published$|email_notification$|timeline_notification$|spay_|jetpack|wpcom_|wp_|yoast|wpseo|rank_math|aioseo|seopress|elementor|siteorigin|so_|fl_builder|vc_|wpb_|tve_|ct_builder|oxygen|brizy|fusion_|avada_|et_|mfn-|ocean_|neve_|generate_|kadence_|astra|ast-|site-sidebar-layout$|site-content-layout$|site-post-title$|theme-transparent-header-meta$|slide_template$|amp_|ampforwp|essb_|geo_|wpml_|_?edit_)/i;

/** The SEO Framework's switches, saved without a `_`: its own, read elsewhere (#6171), unless ACF defines a field of that name. */
const PLUGIN_SWITCHES = new Set(['exclude_local_search', 'exclude_from_archive']);

/** The kinds of collection field a custom field can become: a choice only from the choices ACF says it offers (#6205). */
export type CustomFieldType = 'string' | 'number' | 'boolean' | 'date' | 'link' | 'enum';

/** The words a credential's key holds, alone or as a pair: a key with one is never offered, even when it is a field. */
const SECRET_WORDS = new Set([
  'token',
  'tokens',
  'secret',
  'secrets',
  'password',
  'passwords',
  'passwd',
  'passphrase',
  'pass',
  'pwd',
  'pw',
  'auth',
  'oauth',
  'apikey',
  'jwt',
  'bearer',
  'credential',
  'credentials',
  'licensekey',
  'privatekey',
  'accesskey',
  'secretkey'
]);
const SECRET_PAIRS = new Set([
  'api key',
  'app key',
  'license key',
  'licence key',
  'private key',
  'access key',
  'signing key',
  'client secret'
]);

/**
 * Whether `key` names a credential (`stripe_api_key`, `oauthAccessToken`, `JWTToken`, `db_pass`), by its words, split at
 * `_`, `-` and capitals. A word that is sometimes one and sometimes not (an event's `pass`, a nurse's `credentials`)
 * counts as one: a field left out can be added by hand, a credential imported can't be taken back.
 */
function secretKey(key: string): boolean {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .map((w) => w.toLowerCase());
  return words.some((w, i) => SECRET_WORDS.has(w) || SECRET_PAIRS.has(`${w} ${words[i + 1]}`));
}

/** An ACF field's key, which the reference row `_name` beside a field's value holds. */
const ACF_REF = /^field_[A-Za-z0-9]+$/;

/** A key that could be a field's own: neither WordPress's, a plugin's, nor a credential's. */
const fieldKey = (key: string) => META_KEY.test(key) && !PLUGIN_KEYS.test(key) && !secretKey(key);

/** The longest serialized list a database dump keeps of a field (#6126): as much as customFieldsOf reads of one. */
const MAX_LIST_CHARS = 100_000;

/**
 * What a database dump keeps of meta row `key` = `value` for customFieldsOf (#6126), which a dump otherwise lets go of
 * (WORDPRESS_META_KEYS); undefined for a row it reads nothing of. A key that could be a field's own keeps its value,
 * trimmed as it is read. A value longer than any read stands in as one that reads the same, so a site's caches are never
 * held whole: a serialized list as an empty one (a flexible content field's layouts still count its rows), anything else
 * as a value that is no field's. Every other row customFieldsOf looks at keeps only what it looks at, never a value:
 * ACF's `_key` reference beside a field (anything else there as empty, so the first row is still the one read), a row
 * under a repeater's or group's name that is no field (`team_0_auth`), and a plugin's key that may count rows.
 */
export function dumpFieldMeta(key: string, value: string): string | undefined {
  const trimmed = value.trim();
  // Copied out when trimming shortened it, so a short value never holds a long cell of padding behind it.
  const v = trimmed.length < value.length ? [...trimmed].join('') : trimmed;
  if (fieldKey(key)) {
    if (v.length <= MAX_FIELD_CHARS) return v;
    const list = /^a:\d+:/.test(v);
    return list && v.length <= MAX_LIST_CHARS ? v : list ? 'a:0:{}' : '{}';
  }
  if (key.startsWith('_')) return fieldKey(key.slice(1)) ? (ACF_REF.test(v) ? v : '') : undefined;
  if (!META_KEY.test(key)) return undefined;
  // A row of another (`<name>_<row>_<field>`): only that it is there counts.
  if (/_\d+_./.test(key)) return '{}';
  // A plugin's key whose value counts rows, or lists layouts; never a credential's, whatever it holds. Only a short count
  // is kept as it is (a code or a PIN is longer, or starts with 0): any other value stands in as none, still the first.
  if (secretKey(key)) return undefined;
  return /^[1-9]\d{0,2}$/.test(v) ? v : /^a:\d+:/.test(v) ? 'a:0:{}' : '';
}

/**
 * What a review keeps (#3699) of meta `meta`, for customFieldsOf to read again as it read it the first time: each
 * custom field it read, as the post has it (every value of one it keeps more than once, `rows`: #6204), with ACF's
 * reference beside it when it has one. Reading only these again finds the same fields (none a repeater or a group held
 * is left to hold one), and nothing it never offers is kept.
 */
export function keptFieldMeta(meta: PostMeta, acf: ReadonlyMap<string, AcfField>, rows?: MetaRows): [string, string][] {
  const kept: [string, string][] = [];
  const read = customFieldsOf(meta, acf, rows);
  for (const [key, f] of Object.entries(read ?? {})) {
    for (const value of rows?.get(key) ?? [meta.get(key)!]) kept.push([key, value]);
    if (f.acf) kept.push([`_${key}`, meta.get(`_${key}`)!]);
  }
  // A key it left unread, as a stand-in that reads as unread again and as nothing else (#6307).
  for (const key of heldFieldKeys(meta, rows, read)) kept.push([key, '{}']);
  return kept;
}

/** Keys that could be fields holding what customFieldsOf left unread (#6307): an update keeps the value here. */
export function heldFieldKeys(meta: PostMeta, rows: MetaRows | undefined, read: SourceFields | undefined): string[] {
  return [...meta].flatMap(([key, raw]) =>
    fieldKey(key) && !(read && Object.hasOwn(read, key)) && (rows?.get(key) ?? [raw]).some((v) => v.trim()) ? [key] : []
  );
}

/** A string as PHP's `serialize()` writes it: its length in bytes. */
const phpString = (s: string) => `s:${new TextEncoder().encode(s).length}:"${s}";`;

/**
 * What the review keeps of an `acf-field` item's settings: its type and its choices (#6205), all customFieldsOf reads of
 * them. A default value or an instruction may hold anything.
 */
export function acfSettingsKept(content: string): string {
  const settings = phpUnserialize(content.slice(0, 100_000));
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) || typeof settings.type !== 'string') return '';
  const type = settings.type.slice(0, 40);
  if (!type) return '';
  const choices = acfChoicesOf(type, settings);
  const kept = choices
    ? // A label that is its value stands in for none, and is written as none, so it is read again as it was.
      `${phpString('choices')}a:${choices.length}:{${choices.map((c) => phpString(c.value) + phpString(c.label === c.value ? '' : c.label)).join('')}}`
    : '';
  return `a:${choices ? 2 : 1}:{${phpString('type')}${phpString(type)}${kept}}`;
}

/** ACF field types whose one value is one of the choices they offer. */
const CHOICE_TYPES = new Set(['select', 'radio', 'button_group']);
/** The most choices read of one field: more than a choice field holds, so a longer list stays text. */
const MAX_CHOICES = 100;

/**
 * The choices an ACF field of type `type` with `settings` offers, in its order, each value as a post keeps it and the
 * label its editors saw (#6205); undefined for a field of another type, a select of several (whose posts keep a list),
 * or one whose choices can't be read whole.
 */
function acfChoicesOf(type: string, settings: Obj): AcfChoice[] | undefined {
  if (!CHOICE_TYPES.has(type)) return undefined;
  const multiple = settings.multiple;
  if (multiple === true || multiple === 1 || multiple === '1') return undefined;
  const raw = settings.choices;
  if (!raw || typeof raw !== 'object') return undefined;
  // Keys 0, 1, 2... come back as a list.
  const keys = Array.isArray(raw) ? raw.map((_, i) => String(i)) : orderedKeys(raw);
  if (!keys.length || keys.length > MAX_CHOICES) return undefined;
  const out: AcfChoice[] = [];
  for (const [i, value] of keys.entries()) {
    const label = Array.isArray(raw) ? raw[i] : raw[value];
    if (typeof label !== 'string' && typeof label !== 'number') return undefined;
    const text = String(label).replace(/\s+/g, ' ').trim().slice(0, 80);
    out.push({ value, label: text || value });
  }
  return out;
}

/** ACF field types whose stored value is one plain value, and the kind of field each becomes. */
export const ACF_TYPES: Record<string, CustomFieldType> = {
  text: 'string',
  textarea: 'string',
  email: 'string',
  select: 'string',
  radio: 'string',
  button_group: 'string',
  color_picker: 'string',
  time_picker: 'string',
  date_time_picker: 'string',
  number: 'number',
  range: 'number',
  true_false: 'boolean',
  date_picker: 'date',
  url: 'link',
  // The posts it names by their IDs (#6146): numbers, which the author may read as links to them.
  post_object: 'number',
  relationship: 'number'
};

/** ACF field types that keep the posts they name by their IDs (#6146): one, or a serialized list of them. */
export const ACF_POST_TYPES = new Set(['post_object', 'relationship']);

/** The IDs value `v` of an ACF field naming posts keeps (#6146): one plain ID, or a serialized list of them; null for any other. */
function postIdsOf(v: string): string[] | null {
  const t = v.trim();
  if (!/^a:\d+:/.test(t)) return null;
  const list = phpUnserialize(t.slice(0, 100_000));
  if (!list || typeof list !== 'object') return null;
  // An ID read as a number past the digits one keeps exactly is none.
  const ids = Object.values(list).map((x) => (typeof x === 'number' && Number.isSafeInteger(x) ? String(x) : x));
  return ids.every((x) => typeof x === 'string' && POST_ID.test(x.trim())) ? ids.map((x) => (x as string).trim()) : null;
}

/** ACF field types that keep other fields' values under their own name (`team_0_name`), each a row of theirs. */
const ACF_CONTAINERS = new Set(['repeater', 'flexible_content', 'group', 'clone']);

/**
 * The ACF field an `acf-field` item of the export defines, by its key (`field_5f1a...`, the item's slug), or null for
 * any other item or one that can't be read. `fieldIds` are the post IDs of the export's ACF fields, which a field
 * inside another has as its parent.
 */
export function acfFieldOf(item: WordPressItem, fieldIds: ReadonlySet<string>): [string, AcfField] | null {
  if (item.type !== 'acf-field' || !/^field_[A-Za-z0-9]+$/.test(item.slug)) return null;
  const settings = phpUnserialize(item.content.slice(0, 100_000));
  const type =
    settings && typeof settings === 'object' && !Array.isArray(settings) && typeof settings.type === 'string' ? settings.type : '';
  if (!type) return null;
  const choices = acfChoicesOf(type, settings as Obj);
  return [
    item.slug,
    {
      type,
      label: item.title.replace(/\s+/g, ' ').trim().slice(0, 80),
      ...(choices ? { choices } : {}),
      nested: fieldIds.has(item.parent)
    }
  ];
}

/** A value PHP serialized or JSON holding a list or an object: never one plain value. */
function structured(value: string): boolean {
  if (/^(a|O|C):\d+:/.test(value)) return true;
  if (!/^[[{]/.test(value)) return false;
  try {
    const v: unknown = JSON.parse(value);
    return !!v && typeof v === 'object';
  } catch {
    return false;
  }
}

/**
 * The custom fields of a post whose meta is `meta` that could be the author's own: each plain value whose key is no
 * plugin's or WordPress's, nor a row of a repeater, flexible content block or group (with its count). `acf` holds the
 * export's ACF fields by key. `rows` holds every value of a key the post keeps more than once (#6204): each plain one
 * is read, in order, the first being the field's `value` and the rest its `more`, so an empty or structured first row
 * never hides those after it. Undefined when it has none.
 */
export function customFieldsOf(meta: PostMeta, acf: ReadonlyMap<string, AcfField>, rows?: MetaRows): SourceFields | undefined {
  /** The ACF field a key's companion `_key` row names, when the export defines it. */
  // Asked only of a key that could be a field: what a review keeps of a post holds no other (#3699).
  const acfOf = (key: string): AcfField | undefined => {
    if (!fieldKey(key)) return undefined;
    const ref = meta.get(`_${key}`)?.trim();
    return ref && ACF_REF.test(ref) ? acf.get(ref) : undefined;
  };
  // The keys holding other fields' values: a repeater's, flexible content's or group's own value is its count or its
  // layouts, and its values are under its name, `<name>_<row>_<field>` (a group's `<name>_<field>`).
  const containers = new Set<string>();
  for (const key of meta.keys()) {
    const def = acfOf(key);
    if (def && ACF_CONTAINERS.has(def.type)) containers.add(key);
  }
  // Without the field's definition, a key counting rows whose values the post has under its name: a row within the
  // count, or one ACF keeps a reference for (under layouts, only those). A key ACF defines as one plain value is
  // never one; every place a row number could start is tried, so `team_2026_0_name` is found under `team_2026` as well
  // as `team`.
  const counts = new Map<string, number>();
  const rowOf = (key: string, name: string, row: number): boolean => {
    const count = counts.get(name);
    return count !== undefined && (row < count || (fieldKey(key) && ACF_REF.test(meta.get(`_${key}`)?.trim() ?? '')));
  };
  for (const [name, raw] of meta) {
    const def = acfOf(name);
    if (containers.has(name) || (def && !ACF_CONTAINERS.has(def.type))) continue;
    const count = raw.trim();
    // Flexible content's layouts: its rows are known by ACF's references alone.
    if (/^a:\d+:/.test(count)) counts.set(name, 0);
    else if (/^\d+$/.test(count)) counts.set(name, Number(count));
  }
  // Only keys some row of it was found under: a count alone is a number.
  const counted = new Set<string>();
  for (const key of meta.keys())
    for (const m of key.matchAll(/(?=_(\d+)_.)/g)) if (rowOf(key, key.slice(0, m.index), Number(m[1]))) counted.add(key.slice(0, m.index));
  const inside = (key: string) => {
    // Under a container: the key itself, or any `_` in it closing one's name (keys are short; containers can be many).
    if (containers.has(key)) return true;
    for (let at = key.indexOf('_'); at > 0; at = key.indexOf('_', at + 1)) if (containers.has(key.slice(0, at))) return true;
    if (counted.has(key)) return true;
    for (const m of key.matchAll(/(?=_(\d+)_.)/g))
      if (counted.has(key.slice(0, m.index)) && rowOf(key, key.slice(0, m.index), Number(m[1]))) return true;
    return false;
  };
  const out: SourceFields = {};
  let n = 0;
  for (const [key, raw] of meta) {
    if (n >= MAX_POST_FIELDS) break;
    if (!fieldKey(key) || inside(key)) continue;
    const def = acfOf(key);
    // An ACF field naming posts keeps several as a serialized list of their IDs (#6146): each one a value, in order, and
    // the field a list.
    const kept = rows?.get(key) ?? [raw];
    const listed = def && ACF_POST_TYPES.has(def.type) ? kept.map(postIdsOf) : [];
    const several = listed.some((ids) => ids !== null);
    // A value longer than a text field holds is no field's: a plugin's cache, or a page of text. Of a key kept more
    // than once, each value that is one, in order: an empty row is no value, and `0` is one.
    const values = kept
      .flatMap((v, i) => listed[i] ?? [v])
      .map((v) => v.trim())
      .filter((value) => value && value.length <= MAX_FIELD_CHARS && !structured(value));
    if (!values.length) continue;
    const [value, ...more] = values;
    // ACF's reference beside it says it is the site's own, whether or not the export defines the field.
    if (PLUGIN_SWITCHES.has(key) && !meta.get(`_${key}`)?.trim().startsWith('field_')) continue;
    // A field inside another, or one ACF keeps as something other than one plain value (a picture's ID, the posts a
    // relationship names), is left to the author.
    if (def && (def.nested || !Object.hasOwn(ACF_TYPES, def.type))) continue;
    out[key] = {
      value,
      ...(def ? { acf: def.type, ...(def.label ? { label: def.label } : {}), ...(def.choices ? { choices: def.choices } : {}) } : {}),
      // Kept more than once, even when only one of its rows holds a value: a list, as WordPress keeps it.
      ...(more.length || several || (rows?.get(key)?.length ?? 0) > 1 ? { more: more.map((v) => ({ value: v })) } : {})
    };
    n++;
  }
  return n ? out : undefined;
}
