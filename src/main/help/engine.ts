/**
 * Studio Help search on a task thread of its own (#5803; the main process's side is service.ts). The thread's first
 * search loads the compiled keyword index, and its first that can be searched by meaning the semantic data's tokenizer
 * and tables (#5808); every later search on that thread reuses them, and only the hits, a few hundred bytes each, go
 * back. Nothing loaded here is ever copied to the main process: it lives exactly as long as the thread, which ends when
 * Help has gone unused for a while.
 */
import { helpQueryHasMeaning, searchHelpByMeaning } from '@shared/help-docs/hybrid';
import { searchHelp } from '@shared/help-docs/search';
import type { HelpSearchHit, HelpSearchQuery } from '@shared/help-docs/types';
import type { ShimmerScorer } from '@shared/help-search/shimmer/scorer';
import type { ThreadTask } from '../thread-protocol';
import { openHelp, type HelpResources, type HelpTextReader } from './resources';
import { openHelpSemanticFiles, type HelpBytesReader } from './semantic';

/** What a search sends its thread: the installed Help, and the query. */
export interface HelpSearchInput {
  resources: HelpResources;
  query: HelpSearchQuery;
}

/** What a thread searches with once it has loaded. */
export interface HelpSearchEngine {
  search(query: HelpSearchQuery): HelpSearchHit[] | Promise<HelpSearchHit[]>;
}

/** Loads what a thread searches with, from `resources`. */
export type HelpEngineLoader = (resources: HelpResources) => Promise<HelpSearchEngine>;

/**
 * The keyword index and the content its hits are drawn from, opened from `resources` as every reader of the installed
 * Help opens it: a file that is missing, damaged or left from another build fails the load, rather than failing every
 * search after it, and every list search walks is a real array, so it can't run on without end.
 *
 * The semantic data is opened by the first query that can use it, once. Data that is missing, damaged or not this
 * Help's own, or that fails a search, is given up for as long as the engine lives, and every search is answered from
 * the keyword index: never an error, and never another try at a load that failed.
 */
export async function loadHelpEngine(
  resources: HelpResources,
  { readText, readBytes }: { readText?: HelpTextReader; readBytes?: HelpBytesReader } = {}
): Promise<HelpSearchEngine> {
  const opened = await openHelp(resources.dir, resources.appVersion, readText);
  if (opened.status !== 'ok') throw new Error(`Help can't be searched: ${opened.problems.join('; ')}`);
  const { manifest, bundle } = opened.value;
  let meaning: Promise<ShimmerScorer | null> | null = null;
  const openMeaning = () =>
    openHelpSemanticFiles(resources.dir, { manifest, catalogue: bundle.catalogue }, readBytes).then(
      (semantic) => (semantic.status === 'ok' ? semantic.value : null),
      () => null
    );
  return {
    async search(query) {
      const scorer = helpQueryHasMeaning(query.text) ? await (meaning ??= openMeaning()) : null;
      if (!scorer) return searchHelp(bundle, query);
      try {
        return searchHelpByMeaning(bundle, (text) => scorer.search(text, Math.max(1, scorer.sections.length)), query);
      } catch {
        meaning = Promise.resolve(null);
        scorer.release();
        return searchHelp(bundle, query);
      }
    }
  };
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
    return { value: await engine.search(query) };
  };
}
