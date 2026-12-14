/**
 * The files compiled Studio Help ships as (#5789), and the one way they are read back. A build writes four JSON files
 * into one folder: the catalogue, the content and the keyword index (`types.ts`), and a manifest naming each with its
 * SHA-256 and size, the app version it was built for, its locales and the size of its index. They are data, never
 * scripts, so nothing parses the manual as JavaScript, and opening one part reads only that part.
 *
 * The semantic data (#5804) is three more files under `semantic/`, which the manifest describes too. Nothing here reads
 * them or judges what the manifest says of them: `semantic.ts` does, so a reader or a keyword search works the same
 * without them, or with a damaged one.
 *
 * Every file is written from the compiled bundle alone, with nothing about when or where it was built, so the same
 * articles and app version give the same bytes. Reading checks the manifest first and every part against it, so a
 * missing, truncated or leftover file from another build is reported by name instead of being read.
 */
import { isEditorLocale, type EditorLocale } from '../i18n/locales';
import { sha256Hex } from '../sha256';
import type { HelpSemanticManifest } from './semantic';
import type { HelpBundle } from './types';

/** The language every article is written in first (corpus.ts, which this module leaves unloaded with its parser). */
const BASE: EditorLocale = 'en';

/** The manifest's shape. A reader refuses any other, so a change to it changes this number. */
export const HELP_PACKAGE_FORMAT = 2;
export const HELP_MANIFEST_FILE = 'manifest.json';
/** The file each compiled part is written to, beside the manifest. */
export const HELP_PART_FILES = { catalogue: 'catalogue.json', content: 'content.json', index: 'index.json' } as const;

export type HelpPart = keyof typeof HELP_PART_FILES;

export interface HelpPackedFile {
  file: string;
  /** SHA-256 of the file's UTF-8 bytes, lowercase hex. */
  sha256: string;
  bytes: number;
}

export interface HelpManifest {
  format: typeof HELP_PACKAGE_FORMAT;
  /** The Studio version this Help was built with, from package.json. */
  appVersion: string;
  /** The locale every article is written in first, and the one the others fall back to. */
  baseLocale: EditorLocale;
  /** Each locale with words of its own, in Studio's locale order, with how many articles and sections it has. */
  locales: Array<{ locale: EditorLocale; articles: number; sections: number }>;
  /** Every section a reader can open (in English, the catalogue). */
  sections: number;
  /** The keyword index's size: its documents (one per section and locale), terms, written forms and labels. */
  index: { docs: number; terms: number; forms: number; labels: number };
  files: Record<HelpPart, HelpPackedFile>;
  /**
   * SHA-256 of the sections semantic search encoded, in catalogue order: each one's reference and text, aliases
   * included, and how the text was normalized (scripts/help-semantic.ts). The postings carry the same digest, so ones
   * compiled from other words are refused even when every reference is the same. Checked only by `semantic.ts`.
   */
  sectionsSha256: string;
  /** The semantic data built with this Help. Checked only by `semantic.ts`. */
  semantic: HelpSemanticManifest;
}

/** What `packHelp` adds to the manifest for the semantic data. */
export type HelpSemanticEntry = Pick<HelpManifest, 'sectionsSha256' | 'semantic'>;

/** One file of a package: its name in the package's folder and its text. */
export interface HelpPackageFile {
  file: string;
  text: string;
}

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/** The text each part of `bundle` is written as, and what the manifest says of it. */
export function packHelpParts(bundle: HelpBundle): { parts: HelpPackageFile[]; files: Record<HelpPart, HelpPackedFile> } {
  const parts = (Object.keys(HELP_PART_FILES) as HelpPart[]).map((part) => ({
    part,
    file: HELP_PART_FILES[part],
    text: `${JSON.stringify(bundle[part])}\n`
  }));
  const files = Object.fromEntries(
    parts.map(({ part, file, text }) => [part, { file, sha256: sha256Hex(text), bytes: utf8Bytes(text) }])
  ) as Record<HelpPart, HelpPackedFile>;
  return { parts: parts.map(({ file, text }) => ({ file, text })), files };
}

/** One digest of the catalogue, content and keyword index `files` describes, which data compiled with them carries. */
export const helpPartsDigest = (files: Record<HelpPart, HelpPackedFile>): string =>
  sha256Hex((Object.keys(HELP_PART_FILES) as HelpPart[]).map((part) => files[part].sha256).join('\n'));

/**
 * Every JSON file of `bundle`'s package for Studio `appVersion`, each part first and the manifest last, which describes
 * the semantic data as `semantic` gives it. A file ends in a newline and is written without indentation, so it stays
 * small and reads the same on every system.
 */
export function packHelp(
  bundle: HelpBundle,
  appVersion: string,
  { sectionsSha256, semantic }: HelpSemanticEntry
): { manifest: HelpManifest; files: HelpPackageFile[] } {
  const { parts, files } = packHelpParts(bundle);
  const { index, catalogue, content } = bundle;
  const manifest: HelpManifest = {
    format: HELP_PACKAGE_FORMAT,
    appVersion,
    baseLocale: BASE,
    locales: content.locales.map((l) => ({
      locale: l.locale,
      articles: l.articles.length,
      sections: l.articles.reduce((n, a) => n + a.sections.length, 0)
    })),
    sections: catalogue.sections.length,
    index: { docs: index.docs.length, terms: index.terms.length, forms: index.forms.length, labels: index.labels.length },
    files,
    sectionsSha256,
    semantic
  };
  return {
    manifest,
    files: [...parts, { file: HELP_MANIFEST_FILE, text: `${JSON.stringify(manifest, null, 2)}\n` }]
  };
}

/** Reads one file of a package by name, or null when it isn't there. It may throw when the file can't be read. */
export type HelpPackageReader = (file: string) => Promise<string | null>;

export type HelpOpened<T> = { status: 'ok'; value: T } | { status: 'unavailable'; problems: string[] };

const unavailable = (...problems: string[]): { status: 'unavailable'; problems: string[] } => ({ status: 'unavailable', problems });

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The text of `file`, null when it is missing, or why it can't be read (a folder in its place, no permission). */
async function readText(read: HelpPackageReader, file: string): Promise<{ text: string | null } | { problem: string }> {
  try {
    return { text: await read(file) };
  } catch (err) {
    return { problem: `${file} can't be read (${message(err)})` };
  }
}

function parseJson(file: string, text: string): { ok: true; value: unknown } | { ok: false; problem: string } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (err) {
    return { ok: false, problem: `${file} is not valid JSON (${message(err)})` };
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function manifestProblems(value: unknown): string[] {
  if (!isRecord(value)) return [`${HELP_MANIFEST_FILE} is not a Help manifest`];
  if (value.format !== HELP_PACKAGE_FORMAT)
    return [`${HELP_MANIFEST_FILE} has format ${JSON.stringify(value.format)}, but this Studio reads format ${HELP_PACKAGE_FORMAT}`];
  const problems: string[] = [];
  const say = (what: string) => problems.push(`${HELP_MANIFEST_FILE} ${what}`);
  if (!isString(value.appVersion)) say('names no app version');
  if (!isEditorLocale(value.baseLocale)) say('names no Studio locale as its base');
  if (
    !Array.isArray(value.locales) ||
    !value.locales.every((l) => isRecord(l) && isEditorLocale(l.locale) && isCount(l.articles) && isCount(l.sections))
  )
    say('does not list each locale with its articles and sections');
  if (!isCount(value.sections)) say('does not count the sections');
  const index = value.index;
  if (!isRecord(index) || !['docs', 'terms', 'forms', 'labels'].every((k) => isCount(index[k])))
    say("does not give the keyword index's size");
  const files = isRecord(value.files) ? value.files : {};
  for (const part of Object.keys(HELP_PART_FILES) as HelpPart[]) {
    const entry = files[part];
    if (
      !isRecord(entry) ||
      entry.file !== HELP_PART_FILES[part] ||
      typeof entry.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(entry.sha256) ||
      !isCount(entry.bytes)
    )
      say(`does not list the ${part} as ${HELP_PART_FILES[part]} with its SHA-256 and size`);
  }
  return problems;
}

const arrays = (v: Record<string, unknown>, keys: string[]) => keys.every((k) => Array.isArray(v[k]));
const isText = (v: unknown): v is string => typeof v === 'string';

/** An article of the content as the reader reads it: its own fields, and each section's. */
const isArticle = (a: unknown) =>
  isRecord(a) &&
  isString(a.id) &&
  isText(a.title) &&
  isText(a.summary) &&
  Array.isArray(a.sections) &&
  a.sections.every(
    (s) =>
      isRecord(s) &&
      isString(s.ref) &&
      (s.anchor === null || isString(s.anchor)) &&
      isText(s.heading) &&
      isText(s.markdown) &&
      isText(s.text) &&
      Array.isArray(s.destinations)
  );

/**
 * Whether a part that matched its digest has the shape the reader and search rely on, so a build that wrote the wrong
 * data under the right name is refused here rather than failing inside a read.
 */
const PART_SHAPES: Record<HelpPart, (v: unknown) => boolean> = {
  catalogue: (v) =>
    isRecord(v) && Array.isArray(v.sections) && v.sections.every((e) => isRecord(e) && isString(e.ref) && isString(e.article)),
  // Every article is written in English first: content without it is damaged, not an empty Help.
  content: (v) =>
    isRecord(v) &&
    Array.isArray(v.locales) &&
    v.locales.every((l) => isRecord(l) && isEditorLocale(l.locale) && Array.isArray(l.articles) && l.articles.every(isArticle)) &&
    v.locales.some((l) => (l as { locale: EditorLocale }).locale === BASE),
  index: (v) => {
    if (!isRecord(v) || !arrays(v, ['docs', 'terms', 'postings', 'forms', 'formTerms', 'labels', 'labelDocs'])) return false;
    const [docs, terms, postings, forms, formTerms, labels, labelDocs] = [
      v.docs,
      v.terms,
      v.postings,
      v.forms,
      v.formTerms,
      v.labels,
      v.labelDocs
    ] as unknown[][];
    return (
      docs.every((d) => isRecord(d) && isString(d.ref) && isEditorLocale(d.locale)) &&
      terms.every(isText) &&
      forms.every(isText) &&
      labels.every(isText) &&
      postings.length === terms.length &&
      formTerms.length === forms.length &&
      labelDocs.length === labels.length &&
      formTerms.every(isCount) &&
      postings.every((p) => Array.isArray(p) && p.every((n) => typeof n === 'number')) &&
      labelDocs.every((l) => Array.isArray(l) && l.every(isCount))
    );
  }
};

/**
 * The manifest of the package `read` reads, checked for its shape and, when `appVersion` is given, for being built for
 * that version, so Help left over from another build is never read as this one's.
 */
export async function openHelpManifest(read: HelpPackageReader, appVersion?: string): Promise<HelpOpened<HelpManifest>> {
  const got = await readText(read, HELP_MANIFEST_FILE);
  if ('problem' in got) return unavailable(got.problem);
  const { text } = got;
  if (text === null) return unavailable(`${HELP_MANIFEST_FILE} is missing`);
  const parsed = parseJson(HELP_MANIFEST_FILE, text);
  if (!parsed.ok) return unavailable(parsed.problem);
  const problems = manifestProblems(parsed.value);
  if (problems.length) return unavailable(...problems);
  const manifest = parsed.value as HelpManifest;
  if (appVersion !== undefined && manifest.appVersion !== appVersion)
    return unavailable(`${HELP_MANIFEST_FILE} was built for Studio ${manifest.appVersion}, not ${appVersion}`);
  return { status: 'ok', value: manifest };
}

/**
 * One part of the package `manifest` describes, read only when its bytes are the ones the manifest names: a part that
 * is missing, changed, or left from another build is unavailable, and says which file and why.
 */
export async function openHelpPart<P extends HelpPart>(
  manifest: HelpManifest,
  part: P,
  read: HelpPackageReader
): Promise<HelpOpened<HelpBundle[P]>> {
  const { file, sha256, bytes } = manifest.files[part];
  const got = await readText(read, file);
  if ('problem' in got) return unavailable(got.problem);
  const { text } = got;
  if (text === null) return unavailable(`${file} is missing, but ${HELP_MANIFEST_FILE} lists it`);
  const actual = sha256Hex(text);
  const size = utf8Bytes(text);
  if (actual !== sha256 || size !== bytes) {
    return unavailable(
      `${file} does not match ${HELP_MANIFEST_FILE}: its SHA-256 is ${actual} (${size} bytes), but the manifest names ${sha256} (${bytes} bytes)`
    );
  }
  const parsed = parseJson(file, text);
  if (!parsed.ok) return unavailable(parsed.problem);
  if (!PART_SHAPES[part](parsed.value)) return unavailable(`${file} is not Help ${part} data`);
  return { status: 'ok', value: parsed.value as HelpBundle[P] };
}

/** The manifest and every part, each checked as `openHelpManifest` and `openHelpPart` check them. */
export async function openHelpPackage(
  read: HelpPackageReader,
  appVersion?: string
): Promise<HelpOpened<{ manifest: HelpManifest; bundle: HelpBundle }>> {
  const manifest = await openHelpManifest(read, appVersion);
  if (manifest.status !== 'ok') return manifest;
  const [catalogue, content, index] = await Promise.all([
    openHelpPart(manifest.value, 'catalogue', read),
    openHelpPart(manifest.value, 'content', read),
    openHelpPart(manifest.value, 'index', read)
  ]);
  const problems = [catalogue, content, index].flatMap((p) => (p.status === 'ok' ? [] : p.problems));
  if (catalogue.status !== 'ok' || content.status !== 'ok' || index.status !== 'ok') return unavailable(...problems);
  return {
    status: 'ok',
    value: { manifest: manifest.value, bundle: { catalogue: catalogue.value, content: content.value, index: index.value } }
  };
}
