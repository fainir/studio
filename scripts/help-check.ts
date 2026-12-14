/**
 * `npm run help:check`: the author's check of Studio Help (#5789, documentation/AUTHORING.md). It builds Help from
 * `documentation/` exactly as the app's build does (scripts/help-build.ts), in memory, and reports every problem by
 * file, line and column, or what will ship: each locale's articles and sections, the keyword index, the semantic data,
 * and each file's size and SHA-256. The built files are read back through the same checks the app opens them with.
 *
 *     npm run help:check                                    check the source
 *     npm run help:check -- --search "wxr file" [--locale ar]   the sections a search finds, best first
 *     npm run help:check -- --read importing.wordpress#file-types   one section, as the reader gets it
 *     npm run help:check -- --built [--dir out/main/help]   also check what the last build wrote is this source's
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isEditorLocale, type EditorLocale } from '@shared/i18n/locales';
import { openHelpPackage, type HelpManifest, type HelpPackedFile } from '@shared/help-docs/package';
import { readHelpSection } from '@shared/help-docs/reader';
import { searchHelpByMeaning } from '@shared/help-docs/hybrid';
import { HELP_SEMANTIC_FILES, loadHelpSemantic, type HelpSemanticPart } from '@shared/help-docs/semantic';
import { helpFileReader } from '../src/main/help/resources';
import { openInstalledHelpSemantic } from '../src/main/help/semantic';
import { appVersion, buildHelp, HELP_SOURCE_DIR, HelpBuildError, HelpSemanticBuildError } from './help-build';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));

export interface HelpCheckOptions {
  /** The Help source; `documentation/` by default. */
  root?: string;
  /** The folder a build wrote Help to; `out/main/help` by default. */
  builtDir?: string;
  version?: string;
  log?: (line: string) => void;
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

/** Runs the check with `argv` (the arguments after the script) and returns its exit code. */
export async function runHelpCheck(argv: string[], options: HelpCheckOptions = {}): Promise<number> {
  const log = options.log ?? ((line: string) => console.log(line));
  const { values } = parseArgs({
    args: argv,
    options: {
      search: { type: 'string' },
      read: { type: 'string' },
      locale: { type: 'string', default: 'en' },
      built: { type: 'boolean', default: false },
      dir: { type: 'string' }
    },
    strict: true
  });
  if (!isEditorLocale(values.locale)) {
    log(`--locale ${values.locale} is not one of Studio's locales`);
    return 2;
  }
  const locale: EditorLocale = values.locale;
  const version = options.version ?? appVersion();

  let built;
  try {
    built = buildHelp(options.root ?? HELP_SOURCE_DIR, version);
  } catch (err) {
    if (!(err instanceof HelpBuildError || err instanceof HelpSemanticBuildError)) throw err;
    log(err.message);
    return 1;
  }
  const texts = new Map(built.files.map((f) => [f.file, f.text]));
  const opened = await openHelpPackage(async (file) => texts.get(file) ?? null, version);
  if (opened.status !== 'ok') {
    log(`The built Help does not read back:\n${opened.problems.map((p) => `  ${p}`).join('\n')}`);
    return 1;
  }
  const { manifest, bundle } = opened.value;
  log(describe(manifest));

  if (values.built) {
    const dir = resolve(values.dir ?? options.builtDir ?? resolve(repo, 'out', 'main', 'help'));
    const there = await openHelpPackage(helpFileReader(dir), version);
    if (there.status !== 'ok') {
      log(`${dir} can't be read as Help:\n${there.problems.map((p) => `  ${p}`).join('\n')}\nBuild the app again (npm run build).`);
      return 1;
    }
    const semantic = await openInstalledHelpSemantic(dir, version);
    if (semantic.status !== 'ok') {
      log(
        `${dir} can't be searched by meaning:\n${semantic.problems.map((p) => `  ${p}`).join('\n')}\nBuild the app again (npm run build).`
      );
      return 1;
    }
    semantic.value.release();
    const digests = new Map(shippedFiles(there.value.manifest).map((f) => [f.file, f.sha256]));
    const stale = shippedFiles(manifest).filter((f) => digests.get(f.file) !== f.sha256);
    if (stale.length) {
      log(
        `${dir} was built from other Help: ${stale.map((f) => f.file).join(', ')} differ from the source. ` +
          'Build again (npm run build, or restart npm run dev) to see this source in the app.'
      );
      return 1;
    }
    log(`${dir} matches the source.`);
  }

  if (values.read !== undefined) {
    const read = readHelpSection(bundle.content, values.read, locale);
    if (read.status !== 'ok') {
      log(`help:${values.read} can't be read: ${read.reason === 'invalid' ? 'it is not a section reference' : 'no section has it'}`);
      return 1;
    }
    const { section } = read;
    log(`\n${section.articleTitle}: ${section.heading} (${section.ref}, ${section.locale})`);
    if (section.destinations.length) log(`Destinations: ${section.destinations.join(', ')}`);
    log(`\n${section.markdown}`);
  }

  if (values.search !== undefined) {
    // As the app searches (src/main/help/engine.ts), over the files it would ship with.
    const bytes = new Map(built.assets.map((a) => [a.file, a.bytes]));
    const parts = Object.entries(HELP_SEMANTIC_FILES).map(([part, file]) => [part, bytes.get(file)!]);
    const semantic = loadHelpSemantic(manifest, bundle.catalogue, Object.fromEntries(parts) as Record<HelpSemanticPart, Uint8Array>);
    if (semantic.status !== 'ok') {
      log(`The built Help can't be searched by meaning:\n${semantic.problems.map((p) => `  ${p}`).join('\n')}`);
      return 1;
    }
    const scorer = semantic.value;
    const hits = searchHelpByMeaning(bundle, (text) => scorer.search(text, scorer.sections.length), { text: values.search, locale });
    scorer.release();
    log(`\n${hits.length} result(s) for "${values.search}" in ${locale}:`);
    for (const hit of hits)
      log(`${String(hit.rank).padStart(3)}. ${hit.ref}  ${hit.articleTitle}: ${hit.heading}  (score ${hit.score.toFixed(4)})`);
  }
  return 0;
}

/** Every file the manifest lists: the parts, then the semantic data. */
const shippedFiles = (manifest: HelpManifest): HelpPackedFile[] => [
  ...Object.values(manifest.files),
  ...Object.values(manifest.semantic.files)
];

function describe(manifest: HelpManifest): string {
  const lines = [`Studio Help for ${manifest.appVersion}: ${manifest.sections} sections`];
  for (const l of manifest.locales) lines.push(`  ${l.locale}: ${l.articles} article(s), ${l.sections} section(s)`);
  const { docs, terms, labels } = manifest.index;
  lines.push(`  keyword index: ${docs} document(s), ${terms} term(s), ${labels} label(s)`);
  const { model, sections, vocabulary, postings } = manifest.semantic;
  lines.push(
    `  semantic data: ${sections} section(s), ${postings} posting(s), ${vocabulary} token(s), ${model.repo} ${model.revision.slice(0, 12)}`
  );
  const files = shippedFiles(manifest);
  for (const f of files) lines.push(`  ${f.file.padEnd(29)} ${kb(f.bytes).padStart(9)}  ${f.sha256}`);
  lines.push(`  ${'all of it'.padEnd(29)} ${kb(files.reduce((n, f) => n + f.bytes, 0)).padStart(9)}`);
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runHelpCheck(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  );
}
