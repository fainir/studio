/**
 * `npm run help:check`: the author's check of Studio Help (#5789, documentation/AUTHORING.md). It builds Help from
 * `documentation/` exactly as the app's build does (scripts/help-build.ts), in memory, and reports every problem by
 * file, line and column, or what will ship: each locale's articles and sections, the keyword index and each file's
 * SHA-256. The built files are read back through the same checks the app opens them with.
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
import { openHelpPackage, type HelpManifest, type HelpPart } from '@shared/help-docs/package';
import { readHelpSection } from '@shared/help-docs/reader';
import { searchHelp } from '@shared/help-docs/search';
import { helpFileReader } from '../src/main/help/resources';
import { appVersion, buildHelp, HELP_SOURCE_DIR, HelpBuildError } from './help-build';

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
    if (!(err instanceof HelpBuildError)) throw err;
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
    const stale = (Object.keys(manifest.files) as HelpPart[]).filter(
      (p) => there.value.manifest.files[p].sha256 !== manifest.files[p].sha256
    );
    if (stale.length) {
      log(
        `${dir} was built from other Help: ${stale.map((p) => manifest.files[p].file).join(', ')} differ from the source. ` +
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
    const hits = searchHelp(bundle, { text: values.search, locale });
    log(`\n${hits.length} result(s) for "${values.search}" in ${locale}:`);
    for (const hit of hits)
      log(`${String(hit.rank).padStart(3)}. ${hit.ref}  ${hit.articleTitle}: ${hit.heading}  (score ${hit.score.toFixed(2)})`);
  }
  return 0;
}

function describe(manifest: HelpManifest): string {
  const lines = [`Studio Help for ${manifest.appVersion}: ${manifest.sections} sections`];
  for (const l of manifest.locales) lines.push(`  ${l.locale}: ${l.articles} article(s), ${l.sections} section(s)`);
  const { docs, terms, labels } = manifest.index;
  lines.push(`  keyword index: ${docs} document(s), ${terms} term(s), ${labels} label(s)`);
  for (const f of Object.values(manifest.files)) lines.push(`  ${f.file.padEnd(15)} ${kb(f.bytes).padStart(9)}  ${f.sha256}`);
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
