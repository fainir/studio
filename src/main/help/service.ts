/**
 * Studio Help for the main process (#5803): the one service Help and both assistants share, given where the compiled
 * bundle is (engine.ts HelpResources) and how to start a task thread.
 *
 * - **Listing and reading** read the compiled content alone, each time, and keep nothing: no index, tokenizer or
 *   thread, so browsing Help or showing an old citation costs a file read and nothing more.
 * - **Searching** happens on a task thread of Help's own (a one-thread pool, apart from the app's shared one, so no
 *   other work keeps it alive), started by the first search that has a word in it. That thread loads the index once
 *   and answers every search after it. It ends `HELP_SEARCH_IDLE_MS` after its last search has finished, a search before
 *   then putting that off again, and on quit; the next search starts a clean thread, which loads again.
 * - **One search at a time** goes to the thread. The rest wait here in turn, at most `HELP_SEARCH_QUEUE_LIMIT` of them,
 *   and a search asked for again while it waits or runs is answered with the first one's hits.
 * - **Giving up.** A caller whose signal aborts is answered at once with its reason. A search nobody is waiting for any
 *   more is dropped until its thread has it (while it waits here, or for a thread still ending); after that it finishes
 *   on the thread anyway, since ending a thread part way through a search throws its loaded index away, and typing
 *   would otherwise cost a load a keystroke.
 * - **Failure.** A search its thread fails or ends ends that thread before the next search is sent, so the next one
 *   starts clean, and loads again.
 */
import { addAbortListener } from 'node:events';
import { readFile } from 'node:fs/promises';
import type { EditorLocale } from '@shared/i18n/locales';
import { listHelpSections, readHelpSection } from '@shared/help-docs/reader';
import type { HelpContent, HelpReadResult, HelpSearchHit, HelpSearchQuery, HelpSectionSummary } from '@shared/help-docs/types';
import { createThreadPool, type ThreadHandle } from '../thread-pool';
import type { HelpResources, HelpSearchInput, HelpTextReader } from './engine';

/** How long Help's search thread, and everything it has loaded, outlives its last search. */
export const HELP_SEARCH_IDLE_MS = 180_000;
/** How many searches may wait for their turn, beside the one being run. */
export const HELP_SEARCH_QUEUE_LIMIT = 8;
/**
 * What one search holds at once, beside the index its thread keeps: the query, its hits and the scoring's working
 * lists. The thread runs one search at a time, so this only has to fit the pool's budget.
 */
const HELP_SEARCH_BYTES = 4 * 1024 * 1024;
/** The task's module in thread-tasks/. */
const HELP_SEARCH_TASK = 'help-search';

type HelpSearchTask = typeof import('../thread-tasks/help-search').default;

export type HelpServiceErrorCode = 'unavailable' | 'queue-full' | 'stopped';

/** Why Help gave no answer, other than the caller's own abort (which rejects with its signal's reason). */
export class HelpServiceError extends Error {
  readonly code: HelpServiceErrorCode;
  constructor(code: HelpServiceErrorCode, message: string) {
    super(message);
    this.name = 'HelpServiceError';
    this.code = code;
  }
}

export interface HelpService {
  /** Every section, in reading order, titled in `locale` where it is translated. */
  list(locale: EditorLocale): Promise<HelpSectionSummary[]>;
  /** The section `ref` names (readHelpSection): a citation's, too, however old. */
  read(ref: string, locale: EditorLocale): Promise<HelpReadResult>;
  /** Up to ten sections for `query`, best first; none, at once, when it has no word to look for. */
  search(query: HelpSearchQuery, opts?: { signal?: AbortSignal }): Promise<HelpSearchHit[]>;
  /** End the search thread and answer everything waiting, for good (the app is quitting). */
  stop(): void;
}

export interface HelpServiceOptions {
  resources: HelpResources;
  /** Starts a task thread that has the `help-search` task (thread-pool.ts spawnThread). */
  spawn: () => ThreadHandle;
  idleMs?: number;
  queueLimit?: number;
  /** Reads a file's text, for listing and reading. */
  readText?: HelpTextReader;
}

/**
 * Whether `text` could find anything: search only matches letters, digits and marks, after folding compatibility forms
 * (`™` is `TM`), so text with none of them never does, and is answered without a thread. Of what its own normalising
 * (tokenize.ts normalizeHelpText) removes after that, only apostrophes are none of those, and taking one out can join
 * the halves of a letter written either side of it, so they go here too: nothing search finds is missed.
 */
export function helpQueryHasWords(text: string): boolean {
  return /[\p{L}\p{N}\p{M}]/u.test(text.normalize('NFKD').replace(/['’]/g, ''));
}

interface Waiter {
  resolve(hits: HelpSearchHit[]): void;
  reject(reason: unknown): void;
  /** Takes the caller's abort listener off its signal. */
  unlisten(): void;
}

/** A search, and everyone waiting for its hits. */
interface Entry {
  key: string;
  query: HelpSearchQuery;
  waiters: Set<Waiter>;
  /** Takes it back from the pool while it waits there for a thread, one still ending: never once a thread has it. */
  withdraw: AbortController;
  /** Its thread has it, and it finishes there. */
  sent: boolean;
}

export function createHelpService(opts: HelpServiceOptions): HelpService {
  const resources: HelpResources = { catalogue: opts.resources.catalogue, content: opts.resources.content, index: opts.resources.index };
  const readText = opts.readText ?? ((path: string) => readFile(path, 'utf8'));
  const queueLimit = opts.queueLimit ?? HELP_SEARCH_QUEUE_LIMIT;
  const pool = createThreadPool(opts.spawn, { size: 1, idleMs: opts.idleMs ?? HELP_SEARCH_IDLE_MS });
  const waiting: Entry[] = [];
  /** The search sent to the thread and not yet answered. */
  let active: Entry | null = null;
  let stopped = false;

  const stoppedError = () => new HelpServiceError('stopped', 'Help has stopped.');

  const answer = (entry: Entry, ok: boolean, value: unknown) => {
    for (const waiter of entry.waiters) {
      waiter.unlisten();
      // Each caller's own hits, so none can change another's.
      if (ok) waiter.resolve((value as HelpSearchHit[]).map((hit) => ({ ...hit })));
      else waiter.reject(value);
    }
    entry.waiters.clear();
  };

  /** Send the next search waiting, if the thread has none. */
  const next = () => {
    if (stopped || active) return;
    const entry = waiting.shift();
    if (!entry) return;
    active = entry;
    const input: HelpSearchInput = { resources, query: entry.query };
    // Its signal is aborted only before its input is made, while no thread has it: aborting a task a thread is running
    // ends that thread, and with it the loaded index.
    void pool
      .run<HelpSearchTask>(HELP_SEARCH_TASK, {
        bytes: HELP_SEARCH_BYTES,
        signal: entry.withdraw.signal,
        prepare: () => {
          entry.sent = true;
          return { value: input };
        }
      })
      .then(
        (hits) => finish(entry, true, hits),
        () => finish(entry, false, new HelpServiceError('unavailable', 'Help could not be searched.'))
      );
  };

  const finish = (entry: Entry, ok: boolean, value: unknown) => {
    // Stopped meanwhile: everyone has had their answer.
    if (active !== entry) return;
    active = null;
    // Taken back before any thread had it (and nobody has joined it since): nothing ran, so nothing failed.
    if (entry.withdraw.signal.aborted && !entry.sent) {
      next();
      return;
    }
    // The thread may hold a broken or half-loaded index: it ends before the next search can reach it.
    if (!ok) pool.trim();
    answer(entry, ok, value);
    next();
  };

  const leave = (entry: Entry, waiter: Waiter, reason: unknown) => {
    if (!entry.waiters.delete(waiter)) return;
    waiter.unlisten();
    waiter.reject(reason);
    if (entry.waiters.size) return;
    // Nobody waits for it: dropped until a thread has it, and left to finish once one has.
    const at = waiting.indexOf(entry);
    if (at >= 0) waiting.splice(at, 1);
    else if (entry === active && !entry.sent) entry.withdraw.abort();
  };

  const content = async (): Promise<HelpContent> => {
    if (stopped) throw stoppedError();
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readText(resources.content));
    } catch {
      throw new HelpServiceError('unavailable', 'Help could not be read.');
    }
    // Every article is written in English first: content without it is damaged, not empty.
    const locales = (parsed as Partial<HelpContent> | null)?.locales;
    if (!Array.isArray(locales) || !locales.some((l: unknown) => (l as { locale?: unknown } | null)?.locale === 'en'))
      throw new HelpServiceError('unavailable', 'Help is not in a form this version can read.');
    return parsed as HelpContent;
  };

  /** `use` on the content, any failure of a damaged bundle's answered as Help being unavailable. */
  const withContent = async <T>(use: (content: HelpContent) => T): Promise<T> => {
    const parsed = await content();
    try {
      return use(parsed);
    } catch {
      throw new HelpServiceError('unavailable', 'Help is not in a form this version can read.');
    }
  };

  return {
    list: (locale) => withContent((c) => listHelpSections(c, locale)),
    read: (ref, locale) => withContent((c) => readHelpSection(c, ref, locale)),
    search(query, { signal } = {}) {
      // Read once, before anything else, so nothing of the caller's runs after the checks below.
      const { text, locale, limit } = query;
      if (stopped) return Promise.reject(stoppedError());
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (typeof text !== 'string' || !helpQueryHasWords(text)) return Promise.resolve([]);
      // A copy of what the thread needs, nothing else of the caller's object; the key tells an omitted limit, NaN and
      // Infinity apart, as search reads each differently.
      const asked: HelpSearchQuery = limit === undefined ? { text, locale } : { text, locale, limit };
      const key = JSON.stringify([text, locale, limit === undefined ? null : String(limit)]);
      return new Promise<HelpSearchHit[]>((resolve, reject) => {
        // Joined while it waits or runs, unless it has been taken back.
        let entry = active?.key === key && !active.withdraw.signal.aborted ? active : waiting.find((e) => e.key === key);
        if (!entry) {
          // With nothing running it goes straight to the thread, so waits for nothing.
          if (active && waiting.length >= queueLimit) {
            reject(new HelpServiceError('queue-full', `Help is already searching for ${queueLimit} other things.`));
            return;
          }
          entry = { key, query: asked, waiters: new Set(), withdraw: new AbortController(), sent: false };
          waiting.push(entry);
        }
        const joined = entry;
        const waiter: Waiter = { resolve, reject, unlisten: () => undefined };
        joined.waiters.add(waiter);
        if (signal) {
          // Heard even when another of the signal's listeners stops the event going further.
          const listening = addAbortListener(signal, () => leave(joined, waiter, signal.reason));
          waiter.unlisten = () => listening[Symbol.dispose]();
        }
        next();
      });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      const entries = active ? [active, ...waiting.splice(0)] : waiting.splice(0);
      active = null;
      for (const entry of entries) answer(entry, false, stoppedError());
      pool.stop();
    }
  };
}
