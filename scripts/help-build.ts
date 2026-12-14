/**
 * Builds Studio Help from `documentation/` (#5789): every article read and checked (`readHelpCorpus`), compiled
 * (`compileHelp`), encoded for semantic search (`compileHelpSemantic`) and packed (`packHelp`) into the files the app
 * reads. The main build emits them into `out/main/help/` (`helpCataloguePlugin`, in electron.vite.config.ts), so dev,
 * build, pack and dist all carry the Help of the checkout they were built from, and nothing else writes it. `npm run
 * help:check` builds the same files in memory to check and search them, or checks what a build wrote
 * (scripts/help-check.ts).
 *
 * The whole corpus is rebuilt every time, so a deleted or renamed article leaves nothing behind, and a corpus with any
 * problem fails the build with each one named by file, line and column.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileHelp } from '../src/shared/help-docs/bundle';
import { readHelpCorpus, type HelpCorpus, type HelpSourceFile } from '../src/shared/help-docs/corpus';
import { helpPartsDigest, packHelp, packHelpParts, type HelpManifest, type HelpPackageFile } from '../src/shared/help-docs/package';
import { HELP_SEMANTIC_FILES, loadHelpSemantic, type HelpSemanticPart } from '../src/shared/help-docs/semantic';
import type { HelpBundle } from '../src/shared/help-docs/types';
import { ShimmerDataError } from '../src/shared/help-search/shimmer/errors';
import type { ShimmerScorer } from '../src/shared/help-search/shimmer/scorer';
import { compileHelpSemantic } from './help-semantic';
import { SHIMMER_ASSETS, SHIMMER_FILES } from './help-search/shimmer-encoder';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The Help source folder of this checkout. */
export const HELP_SOURCE_DIR = join(repo, 'documentation');
/** Where the main build writes Help, relative to its output folder (`out/main`). */
export const HELP_OUT_SUBDIR = 'help';

/** Studio's version, which every Help manifest records. */
export function appVersion(): string {
  return (JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { version: string }).version;
}

/** Every Markdown file and every folder under `root`, at any depth, absolute and in path order, with none of them read. */
function listHelpSources(root: string): { paths: string[]; dirs: string[] } {
  const paths: string[] = [];
  const dirs: string[] = [];
  const walk = (dir: string) => {
    dirs.push(dir);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) paths.push(full);
    }
  };
  walk(root);
  return { paths: paths.sort(), dirs: dirs.sort() };
}

/**
 * Every Markdown file under `root` with its path relative to `root` (`/`-separated) and its text, in path order. Which
 * of them are articles is `readHelpCorpus`'s to decide.
 */
export function readHelpSources(root: string): HelpSourceFile[] {
  return listHelpSources(root)
    .paths.map((full) => ({ path: relative(root, full).split(sep).join('/'), source: readFileSync(full, 'utf8') }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A Help source that can't ship: every problem in it, one per line, as `documentation/<file> <line>:<column> <message>`. */
export class HelpBuildError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `Studio Help has ${problems.length} problem(s). Fix each in its file (documentation/README.md has the rules), ` +
        `then run \`npm run help:check\`:\n${problems.map((p) => `  ${p}`).join('\n')}`
    );
    this.name = 'HelpBuildError';
  }
}

/** Semantic data that can't be built: a pinned model file that is missing or changed, or data that doesn't fit together. */
export class HelpSemanticBuildError extends Error {
  constructor(reason: string) {
    super(`Studio Help's semantic search data can't be built: ${reason}`);
    this.name = 'HelpSemanticBuildError';
  }
}

export interface HelpBuild {
  bundle: HelpBundle;
  manifest: HelpManifest;
  /** The JSON files, the manifest last. */
  files: HelpPackageFile[];
  /** The semantic data's files (src/shared/help-docs/semantic.ts), as bytes. */
  assets: Array<{ file: string; bytes: Uint8Array }>;
}

/**
 * Reads, checks, compiles and packs the Help source in `root` for Studio `version`, encoded with the pinned model in
 * `modelDir`. Throws `HelpBuildError` or `HelpSemanticBuildError`.
 */
export function buildHelp(root = HELP_SOURCE_DIR, version = appVersion(), modelDir = SHIMMER_ASSETS): HelpBuild {
  const corpus = readHelpCorpus(readHelpSources(root));
  // Named from the checkout when the source is in it (documentation/en/…), so an editor can open each problem's place.
  const inRepo = relative(repo, root);
  const shown = (inRepo && !inRepo.startsWith('..') && !isAbsolute(inRepo) ? inRepo : root).split(sep).join('/');
  if (corpus.problems.length) throw new HelpBuildError(corpus.problems.map((p) => `${shown}/${p.file} ${p.line}:${p.column} ${p.message}`));
  if (!corpus.locales.get('en')?.size) throw new HelpBuildError([`${shown} has no English article (en/)`]);
  const { scorer, ...built } = compileHelpFiles(corpus, compileHelp(corpus), version, modelDir);
  scorer.release();
  return built;
}

/**
 * The files Help ships as, from a checked `corpus` and what it compiled to, and the scorer the semantic ones open as,
 * which the caller releases. What ships is opened as the app opens it, so data that doesn't belong together fails here
 * and not in the app.
 */
export function compileHelpFiles(
  corpus: HelpCorpus,
  bundle: HelpBundle,
  version: string,
  modelDir = SHIMMER_ASSETS
): HelpBuild & { scorer: ShimmerScorer } {
  const { entry, assets } = semanticOf(corpus, helpPartsDigest(packHelpParts(bundle).files), modelDir);
  const packed = packHelp(bundle, version, entry);
  const opened = loadHelpSemantic(packed.manifest, bundle.catalogue, assets);
  if (opened.status !== 'ok') throw new HelpSemanticBuildError(opened.problems.join('; '));
  const parts = Object.keys(HELP_SEMANTIC_FILES) as HelpSemanticPart[];
  return {
    bundle,
    ...packed,
    assets: parts.map((part) => ({ file: HELP_SEMANTIC_FILES[part], bytes: assets[part] })),
    scorer: opened.value
  };
}

function semanticOf(corpus: HelpCorpus, partsSha256: string, modelDir: string) {
  try {
    return compileHelpSemantic(corpus, partsSha256, modelDir);
  } catch (err) {
    if (err instanceof ShimmerDataError) throw new HelpSemanticBuildError(err.message);
    throw err;
  }
}

/** The parts of a Rollup or Rolldown plugin context the Help plugin uses. */
interface HelpPluginContext {
  addWatchFile(id: string): void;
  emitFile(file: { type: 'asset'; fileName: string; source: string | Uint8Array }): string;
  error(message: string): never;
}

/**
 * The main build's Help (electron.vite.config.ts). At the start of every build, dev builds included, the Help source is
 * read, checked and compiled, and a source with a problem fails the build there, naming each, before anything is
 * written. Its files are emitted as assets under `help/` in the build's output (`out/main/help/`) as the bundle is
 * written, after Vite's own asset handling, so they ship whether or not a server build emits its other assets (as
 * `sync-sources.mjs` is). The build empties its output first, so nothing of an earlier build's Help is left. A watching
 * build (`npm run dev -- --watch`) watches every Markdown file and folder of the source and the pinned model's files, so
 * an edit, a new article or a deleted one rebuilds Help, whole. Nothing is kept from one build to the next.
 */
export function helpCataloguePlugin(root = HELP_SOURCE_DIR, version?: string, modelDir = SHIMMER_ASSETS) {
  let built: HelpBuild | null = null;
  return {
    name: 'siteorigin-help-catalogue',
    buildStart(this: HelpPluginContext) {
      built = null;
      // Before any file is read, so a watching build that fails on one waits for its fix.
      for (const path of [modelDir, ...['source.json', ...SHIMMER_FILES].map((name) => join(modelDir, name))]) this.addWatchFile(path);
      const { paths, dirs } = listHelpSources(root);
      for (const path of [...dirs, ...paths]) this.addWatchFile(path);
      try {
        built = buildHelp(root, version ?? appVersion(), modelDir);
      } catch (err) {
        if (!(err instanceof HelpBuildError || err instanceof HelpSemanticBuildError)) throw err;
        this.error(err.message);
      }
    },
    generateBundle(this: HelpPluginContext) {
      if (!built) this.error('Studio Help was not built at the start of this build');
      const files = [
        ...built.files.map((f) => ({ file: f.file, source: f.text })),
        ...built.assets.map((f) => ({ file: f.file, source: f.bytes }))
      ];
      for (const { file, source } of files) this.emitFile({ type: 'asset', fileName: `${HELP_OUT_SUBDIR}/${file}`, source });
    }
  };
}
