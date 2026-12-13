/**
 * Reading a value out of what a source sent by its path ("fields.avatar.url", "items[0].title"), and filling in the
 * secrets a source's settings name (`${secret:NAME}`). Both run in the sync worker, on what a server sent: a path only
 * ever reads an object's own properties, so nothing a record holds can reach the language's own (`__proto__`).
 */

/** One step of a path: an object's property, or a list's position. */
type Step = string | number;

const STEP_RE = /^[^.[\]]+$/;

/** A path's steps, or null when it is not one: dot-separated names, with `[n]` (or `.n`) for a position in a list. */
export function pathSteps(path: string): Step[] | null {
  if (typeof path !== 'string' || !path.trim() || path.length > 300) return null;
  const steps: Step[] = [];
  for (const part of path.split('.')) {
    const m = /^([^[\]]*)((?:\[\d{1,6}\])*)$/.exec(part);
    if (!m) return null;
    const [, name, indexes] = m;
    if (name) {
      if (!STEP_RE.test(name)) return null;
      steps.push(/^\d{1,6}$/.test(name) ? Number(name) : name);
    } else if (!indexes) return null;
    for (const i of indexes.matchAll(/\[(\d{1,6})\]/g)) steps.push(Number(i[1]));
  }
  return steps;
}

/** Whether `path` is one a mapping can follow. */
export const isPath = (path: unknown): path is string => typeof path === 'string' && pathSteps(path) !== null;

/**
 * Where a list field's cell (or row key) is read when it is the item itself (#3046): a list of words or numbers
 * (`["dairy", "sesame"]`) has nothing to read inside its items. No path is `.`, so it never names a detail.
 */
export const ITEM_PATH = '.';

/** Whether `path` is one a list field's cell or row key can be read at within an item: a path, or the item itself. */
export const isItemPath = (path: unknown): path is string => path === ITEM_PATH || isPath(path);

/** The value at `path` within a list's item: the item itself at ITEM_PATH. */
export const readItemPath = (item: unknown, path: string): unknown => (path === ITEM_PATH ? item : readPath(item, path));

/**
 * Where a path stopped at a value with nothing inside to read (#5657): the part of the path that reached it, and what
 * it is. A source whose field changed type (a Notion date column made text) leaves `properties.Date.start` stepping
 * into a string, which is no "nothing there".
 */
export interface BlockedStep {
  /** The part of the path that reached it, as `properties.Date` or `items[0]`. */
  at: string;
  found: 'text' | 'number' | 'true' | 'list';
}

/** A path's first steps, written as a path. */
const stepsText = (steps: readonly Step[]): string =>
  steps.reduce<string>((out, s) => (typeof s === 'number' ? `${out}[${s}]` : out ? `${out}.${s}` : s), '');

/**
 * What a step meets that has nothing inside it, when that says more than "nothing there": text, a number, `true`, or a
 * list stepped into by name. Nothing (null, `false`, blank text, an empty list) is nothing: WordPress gives `false` for
 * a field left empty, and PHP writes an empty set of details as `[]`.
 */
function blockedBy(at: unknown, step: Step): BlockedStep['found'] | null {
  if (typeof at === 'string') return at.trim() ? 'text' : null;
  if (typeof at === 'number') return 'number';
  if (at === true) return 'true';
  return Array.isArray(at) && typeof step !== 'number' && at.length ? 'list' : null;
}

/** The value at `path` in `value`, and where it stopped short when it met something with nothing inside to read. */
function walk(value: unknown, path: string): { value: unknown; blocked?: BlockedStep } {
  const steps = pathSteps(path);
  if (!steps) return { value: undefined };
  let at: unknown = value;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (at === null || typeof at !== 'object' || (Array.isArray(at) && typeof step !== 'number')) {
      // The value itself is not what was walked into: a record or row that is no object is said where it is read.
      const found = i ? blockedBy(at, step) : null;
      return found ? { value: undefined, blocked: { at: stepsText(steps.slice(0, i)), found } } : { value: undefined };
    }
    if (Array.isArray(at)) {
      if ((step as number) >= at.length) return { value: undefined };
      at = at[step as number];
    } else {
      const key = String(step);
      if (!Object.hasOwn(at, key)) return { value: undefined };
      at = (at as Record<string, unknown>)[key];
    }
  }
  return { value: at };
}

/** The value at `path` in `value`, or undefined when any step is not there. */
export const readPath = (value: unknown, path: string): unknown => walk(value, path).value;

/**
 * Where `path` stops short in `value` at something with nothing inside to read (text, a number, `true`, a list read by
 * name), or null when it reads, or a step is simply not there.
 */
export const blockedStep = (value: unknown, path: string): BlockedStep | null => walk(value, path).blocked ?? null;

const SECRET_RE = /\$\{secret:([A-Za-z][A-Za-z0-9_-]{0,63})\}/g;

/**
 * What is wrong with how `text` names secrets, or null: every `${` starts a `${secret:NAME}` naming one by a name a
 * secret can have, so a mistyped one is said rather than sent as it is.
 */
export function secretTemplateProblem(text: string): string | null {
  const bare = text.replace(SECRET_RE, '');
  return bare.includes('${')
    ? 'it names a secret in a way that cannot be read: write ${secret:NAME}, where NAME is a letter, then letters, numbers, hyphens and underscores.'
    : null;
}

/** The secrets `text` names with `${secret:NAME}`, once each. */
export function interpolatedSecretNames(text: string): string[] {
  return [...new Set([...text.matchAll(SECRET_RE)].map((m) => m[1]))];
}

/**
 * `text` with each `${secret:NAME}` replaced by that secret's value. A secret it names that was not sent (the store has
 * no such secret) is an error the caller reports in its own words, never by the value.
 */
export function fillSecrets(text: string, secrets: Readonly<Record<string, string>>): { text: string; missing: string | null } {
  let missing: string | null = null;
  const out = text.replace(SECRET_RE, (_all, name: string) => {
    if (Object.hasOwn(secrets, name)) return secrets[name];
    missing ??= name;
    return '';
  });
  return { text: out, missing };
}

/** `fillSecrets` for JSON text: each secret written as a JSON string holds it, so a quote in one never ends the string. */
export function fillSecretsJson(text: string, secrets: Readonly<Record<string, string>>): { text: string; missing: string | null } {
  return fillSecrets(text, Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, JSON.stringify(v).slice(1, -1)])));
}
