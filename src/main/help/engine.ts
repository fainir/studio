/**
 * Studio Help search on a task thread of its own (#5803; the main process's side is service.ts). The thread's first
 * search loads the compiled keyword index, and in time the semantic model's tokenizer and tables (#5808); every later
 * search on that thread reuses them, and only the hits, a few hundred bytes each, go back. Nothing loaded here is ever
 * copied to the main process: it lives exactly as long as the thread, which ends when Help has gone unused for a while.
 */
import { searchHelp } from '@shared/help-docs/search';
import type { HelpSearchHit, HelpSearchQuery } from '@shared/help-docs/types';
import type { ThreadTask } from '../thread-protocol';
import { openHelp, type HelpResources, type HelpTextReader } from './resources';

/** What a search sends its thread: the installed Help, and the query. */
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

/**
 * The keyword index and the content its hits are drawn from, opened from `resources` as every reader of the installed
 * Help opens it: a file that is missing, damaged or left from another build fails the load, rather than failing every
 * search after it, and every list search walks is a real array, so it can't run on without end.
 */
export async function loadKeywordEngine(resources: HelpResources, readText?: HelpTextReader): Promise<HelpSearchEngine> {
  const opened = await openHelp(resources.dir, resources.appVersion, readText);
  if (opened.status !== 'ok') throw new Error(`Help can't be searched: ${opened.problems.join('; ')}`);
  const { bundle } = opened.value;
  return { search: (query) => searchHelp(bundle, query) };
}

/**
 * The search task, loading with `load`: once per thread, on its first search, shared by every search after it (and by
 * any that arrive while it loads). A load that fails is forgotten, so it is never the answer to a later search; a bundle
 * at another place, or of another version, replaces the one loaded.
 */
export function createHelpSearchTask(load: HelpEngineLoader): ThreadTask<HelpSearchInput, HelpSearchHit[]> {
  let loaded: { key: string; engine: Promise<HelpSearchEngine> } | null = null;
  return async ({ resources, query }) => {
    const key = JSON.stringify([resources.dir, resources.appVersion]);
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
