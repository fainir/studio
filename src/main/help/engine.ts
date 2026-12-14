/**
 * Studio Help search on a task thread of its own (#5803; the main process's side is service.ts). The thread's first
 * search loads the compiled keyword index, and in time the semantic model's tokenizer and tables (#5808); every later
 * search on that thread reuses them, and only the hits, a few hundred bytes each, go back. Nothing loaded here is ever
 * copied to the main process: it lives exactly as long as the thread, which ends when Help has gone unused for a while.
 */
import { readFile } from 'node:fs/promises';
import { searchHelp } from '@shared/help-docs/search';
import type { HelpBundle, HelpSearchHit, HelpSearchQuery } from '@shared/help-docs/types';
import type { ThreadTask } from '../thread-protocol';

/**
 * Where a compiled Help bundle is: the absolute path of each part's JSON (`types.ts`). The build that installs them
 * decides their names and folder (#5789); everything here only follows these paths.
 */
export interface HelpResources {
  catalogue: string;
  content: string;
  index: string;
}

/** What a search sends its thread: where the bundle is, and the query. */
export interface HelpSearchInput {
  resources: HelpResources;
  query: HelpSearchQuery;
}

/** What a thread searches with once it has loaded. */
export interface HelpSearchEngine {
  search(query: HelpSearchQuery): HelpSearchHit[];
}

/** Loads what a thread searches with, from `resources`. */
export type HelpEngineLoader = (resources: HelpResources) => Promise<HelpSearchEngine>;

/** Reads the text of a file. */
export type HelpTextReader = (path: string) => Promise<string>;

const readText: HelpTextReader = (path) => readFile(path, 'utf8');

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * The keyword index and the content its hits are drawn from, read from `resources`. A part that can't be read, or isn't
 * the shape it should be, fails the load, rather than failing every search after it; every list search walks is a real
 * array, so a damaged one can't make a search run on without end.
 */
export async function loadKeywordEngine(resources: HelpResources, read: HelpTextReader = readText): Promise<HelpSearchEngine> {
  const [catalogue, content, index] = await Promise.all(
    [resources.catalogue, resources.content, resources.index].map(async (path): Promise<unknown> => JSON.parse(await read(path)))
  );
  if (
    !isObject(catalogue) ||
    !Array.isArray(catalogue.sections) ||
    !catalogue.sections.every(isObject) ||
    !isObject(content) ||
    !Array.isArray(content.locales) ||
    !isObject(index) ||
    !['docs', 'terms', 'postings', 'forms', 'formTerms', 'labels', 'labelDocs'].every((key) => Array.isArray(index[key])) ||
    !(index.docs as unknown[]).every(isObject) ||
    !(index.postings as unknown[]).every(Array.isArray) ||
    !(index.labelDocs as unknown[]).every(Array.isArray)
  )
    throw new TypeError('The Help bundle is not one this version can read.');
  const bundle = { catalogue, content, index } as unknown as HelpBundle;
  return { search: (query) => searchHelp(bundle, query) };
}

/**
 * The search task, loading with `load`: once per thread, on its first search, shared by every search after it (and by
 * any that arrive while it loads). A load that fails is forgotten, so it is never the answer to a later search; bundles
 * at another place replace the one loaded.
 */
export function createHelpSearchTask(load: HelpEngineLoader): ThreadTask<HelpSearchInput, HelpSearchHit[]> {
  let loaded: { key: string; engine: Promise<HelpSearchEngine> } | null = null;
  return async ({ resources, query }) => {
    const key = JSON.stringify([resources.catalogue, resources.content, resources.index]);
    if (loaded?.key !== key) {
      const entry = { key, engine: load(resources) };
      loaded = entry;
      entry.engine.catch(() => {
        if (loaded === entry) loaded = null;
      });
    }
    const engine = await loaded.engine;
    return { value: engine.search(query) };
  };
}
