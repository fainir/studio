/**
 * Studio Help's main-process service (#5803), on fake time, with stand-in threads that run the real search task in
 * process, each loading through a loader of its own that counts its loads: the keyword index's, and a stand-in for the
 * semantic model's. Nothing is loaded or started until a search has a word in it, and listing or reading never loads or
 * starts anything; searches asked at once share one thread and one load; the thread ends once, three idle minutes after
 * its last search and never sooner; and giving up, a failure and quitting each let go of exactly what they should.
 */
import { getEventListeners } from 'node:events';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchHelp } from '@shared/help-docs/search';
import { helpLabelKey, tokenizeHelpText } from '@shared/help-docs/tokenize';
import type { HelpSearchHit, HelpSearchQuery } from '@shared/help-docs/types';
import { createHelpSearchTask, loadHelpEngine, type HelpEngineLoader, type HelpSearchInput } from '../../src/main/help/engine';
import type { HelpResources } from '../../src/main/help/resources';
import {
  createHelpService,
  HELP_SEARCH_IDLE_MS,
  HELP_SEARCH_QUEUE_LIMIT,
  helpQueryHasWords,
  type HelpService,
  type HelpServiceOptions
} from '../../src/main/help/service';
import { createThreadPool, THREAD_IDLE_MS, type ThreadHandle } from '../../src/main/thread-pool';
import type { ThreadReply, ThreadRequest, ThreadTask } from '../../src/main/thread-protocol';
import { HELP_BUNDLE, HELP_VERSION, helpFiles } from './helpers/help-bundle';
import { HelpThread } from './helpers/help-thread';

const RESOURCES: HelpResources = { dir: '/help', appVersion: HELP_VERSION };
const FILE = {
  manifest: join('/help', 'manifest.json'),
  catalogue: join('/help', 'catalogue.json'),
  content: join('/help', 'content.json'),
  index: join('/help', 'index.json')
};
/** The test Help's files by path, `parts` written as the text given. */
const installed = (parts?: Parameters<typeof helpFiles>[0]) =>
  new Map(Object.entries(helpFiles(parts)).map(([name, text]) => [join('/help', name), text]));

/** Everything already due: a search's input made and sent, the thread's answer, and what the service does with it. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => (resolve = res));
  return { promise, resolve };
}

const settled = async (p: Promise<unknown>) => {
  let state = 'pending';
  p.then(
    () => (state = 'resolved'),
    () => (state = 'rejected')
  );
  await tick();
  return state;
};

const q = (text: string, extra: Partial<HelpSearchQuery> = {}): HelpSearchQuery => ({ text, locale: 'en', ...extra });
/** What searching the compiled bundle directly finds. */
const expected = (text: string) => searchHelp(HELP_BUNDLE, q(text));
const asked = (thread: HelpThread) => thread.requests.map((r) => (r.input as HelpSearchInput).query.text);

/** A thread of the app's shared pool that answers every task with its input. */
class EchoThread implements ThreadHandle {
  terminated = 0;
  private listeners = new Map<string, Array<(value: never) => void>>();
  postMessage(request: ThreadRequest) {
    queueMicrotask(() => this.emit('message', { id: request.id, ok: true, output: request.input } satisfies ThreadReply));
  }
  on(event: string, listener: (value: never) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  emit(event: string, value?: unknown) {
    for (const l of this.listeners.get(event) ?? []) l(value as never);
  }
  ref() {}
  unref() {}
  terminate() {
    this.terminated++;
    queueMicrotask(() => this.emit('exit', 1));
    return Promise.resolve(1);
  }
}

const services: HelpService[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.stop();
  vi.useRealTimers();
});

/**
 * A service on stand-in threads. Each thread loads the keyword index from the bundle's files, then a stand-in for the
 * semantic model, which can be held back (`control.hold`) or made to fail (`control.fail`, the next that many loads).
 * Every file read is recorded, the main process's apart from the threads'.
 */
function setup(options: Partial<HelpServiceOptions> & { missing?: string[] } = {}) {
  const files = installed();
  for (const path of options.missing ?? []) files.delete(path);
  const threads: HelpThread[] = [];
  const mainReads: string[] = [];
  const threadReads: string[] = [];
  const counts = { keyword: 0, semantic: 0, searched: [] as string[] };
  const control = { hold: null as ReturnType<typeof deferred> | null, fail: 0 };
  const reader = (into: string[]) => async (path: string) => {
    into.push(path);
    const text = files.get(path);
    if (text === undefined) throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' });
    return text;
  };
  const load: HelpEngineLoader = async (resources) => {
    counts.keyword++;
    const keyword = await loadHelpEngine(resources, { readText: reader(threadReads) });
    if (control.hold) await control.hold.promise;
    if (control.fail > 0) {
      control.fail--;
      throw new Error('the semantic model is damaged');
    }
    counts.semantic++;
    return { search: (query) => (counts.searched.push(query.text), keyword.search(query)) };
  };
  const spawn = vi.fn(() => {
    const t = new HelpThread(load);
    threads.push(t);
    return t;
  });
  const service = createHelpService({ resources: RESOURCES, spawn, readText: reader(mainReads), ...options });
  services.push(service);
  return { service, threads, spawn, files, mainReads, threadReads, counts, control };
}

describe('loading nothing until a search', () => {
  it('starts no thread and loads nothing to start with, for blank or wordless text, a listing, a read or a citation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // The index and catalogue aren't there at all: listing and reading never look for them.
    const { service, spawn, mainReads, threadReads, counts } = setup({ missing: [FILE.index, FILE.catalogue] });
    for (const text of ['', '   \n', '?! — …', '++ / --']) await expect(service.search(q(text))).resolves.toEqual([]);

    const list = await service.list('ar');
    expect(list.map((s) => s.ref)).toEqual(HELP_BUNDLE.catalogue.sections.map((s) => s.ref));
    expect(list.find((s) => s.ref === 'importing.wordpress#existing-project')).toMatchObject({
      articleTitle: 'استيراد موقع ووردبريس',
      heading: 'الاستيراد إلى هذا المشروع',
      locale: 'ar'
    });
    expect(list.find((s) => s.ref === 'importing.wordpress#new-project')).toMatchObject({
      articleTitle: 'استيراد موقع ووردبريس',
      heading: 'Start a new project from WordPress',
      locale: 'en'
    });
    expect(list.find((s) => s.ref === 'history.versions#restore')).toMatchObject({
      articleTitle: 'Saved versions and branches',
      locale: 'en'
    });

    await expect(service.read('importing.wordpress#existing-project', 'en')).resolves.toMatchObject({
      status: 'ok',
      section: { heading: 'Import into this project', destinations: ['import.wordpress', 'history.versions'] }
    });
    // An old citation: one still there, one since deleted, and one that never was a reference.
    await expect(service.read('history.versions#restore', 'ar')).resolves.toMatchObject({ status: 'ok', section: { locale: 'en' } });
    await expect(service.read('importing.wordpress#gone', 'en')).resolves.toEqual({
      status: 'unavailable',
      ref: 'importing.wordpress#gone',
      reason: 'unknown'
    });
    await expect(service.read('../../etc/passwd', 'en')).resolves.toMatchObject({ status: 'unavailable', reason: 'invalid' });

    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS * 4);
    await tick();
    expect(spawn).not.toHaveBeenCalled();
    expect(counts).toEqual({ keyword: 0, semantic: 0, searched: [] });
    expect(threadReads).toEqual([]);
    expect(new Set(mainReads)).toEqual(new Set([FILE.manifest, FILE.content]));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('answers only text with no word in it without a thread, where the search itself would find none', () => {
    const samples = [
      '',
      ' ',
      '?!',
      '—',
      '…',
      '+/-',
      '™',
      'ｗｏｒｄ',
      'ﬁle',
      'é',
      'é',
      '①',
      'ـ',
      '́',
      'WXR',
      '.sql.gz',
      '导入',
      'the',
      "\uD840'\uDC00"
    ];
    for (const text of samples) {
      const words = tokenizeHelpText(text).length > 0 || helpLabelKey(text) !== '';
      // Never answered without the search when the search has something to look for.
      if (words) expect(helpQueryHasWords(text), text).toBe(true);
    }
    expect(['', ' ', '?!', '—', '…', '+/-'].map(helpQueryHasWords)).toEqual([false, false, false, false, false, false]);
    // A compatibility form the search folds into letters.
    expect(helpQueryHasWords('™')).toBe(true);
    expect(helpLabelKey('™')).toBe('tm');
    // The halves of one letter either side of an apostrophe, which the search takes out, joining them.
    const split = '\uD840\u2019\uDC00';
    expect(helpLabelKey(split)).toBe('\u{20000}');
    expect(helpQueryHasWords(split)).toBe(true);
  });

  it('starts one thread for searches asked at once, loads once, and runs a search asked twice once', async () => {
    const { service, spawn, threads, threadReads, counts, control } = setup();
    control.hold = deferred();
    const searches = [service.search(q('wordpress')), service.search(q('saved versions')), service.search(q('wordpress'))];
    await tick();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(counts).toMatchObject({ keyword: 1, semantic: 0 });

    control.hold.resolve();
    const [first, second, again] = await Promise.all(searches);
    expect(first.length).toBeGreaterThan(0);
    expect(first).toEqual(expected('wordpress'));
    expect(second.length).toBeGreaterThan(0);
    expect(second).toEqual(expected('saved versions'));
    expect(again).toEqual(first);
    // Each caller's own copy: one changing its hits changes no one else's.
    expect(again).not.toBe(first);
    first[0].heading = 'changed';
    expect(again[0].heading).not.toBe('changed');
    expect(counts).toEqual({ keyword: 1, semantic: 1, searched: ['wordpress', 'saved versions'] });

    // Warm: the same thread and what it loaded, in another locale too.
    const arabic = await service.search(q('ووردبريس', { locale: 'ar' }));
    expect(arabic.length).toBeGreaterThan(0);
    expect(arabic).toEqual(searchHelp(HELP_BUNDLE, q('ووردبريس', { locale: 'ar' })));
    expect(arabic[0]).toMatchObject({ articleTitle: 'استيراد موقع ووردبريس' });
    const backup = await service.search(q('backup'));
    expect(backup.length).toBeGreaterThan(0);
    expect(backup).toEqual(expected('backup'));
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(counts).toMatchObject({ keyword: 1, semantic: 1 });
    expect(asked(threads[0])).toEqual(['wordpress', 'saved versions', 'ووردبريس', 'backup']);
    // Each part read once, on the thread; the main process holds none of them.
    expect(threadReads.sort()).toEqual(Object.values(FILE).sort());
  });
});

describe('the same words', () => {
  it('in another locale, or with another limit, are a search of their own', async () => {
    const { service, counts, control } = setup();
    control.hold = deferred();
    const english = service.search(q('wordpress'));
    const arabic = service.search(q('wordpress', { locale: 'ar' }));
    const one = service.search(q('wordpress', { limit: 1 }));
    control.hold.resolve();
    const [en, ar, first] = await Promise.all([english, arabic, one]);
    expect(en).toEqual(expected('wordpress'));
    expect(ar).toEqual(searchHelp(HELP_BUNDLE, q('wordpress', { locale: 'ar' })));
    expect(ar[0].articleTitle).toBe('استيراد موقع ووردبريس');
    expect(en[0].articleTitle).toBe('Import a WordPress site');
    expect(first).toEqual(en.slice(0, 1));
    expect(counts.searched).toEqual(['wordpress', 'wordpress', 'wordpress']);
  });
});

describe('the idle thread', () => {
  it('ends once, three idle minutes after the last search, whatever is listed, read or run on the shared threads meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect(HELP_SEARCH_IDLE_MS).toBe(180_000);
    expect(THREAD_IDLE_MS).toBe(30_000);
    const { service, threads, spawn, counts, mainReads } = setup();
    const first = await service.search(q('wordpress'));
    expect(first.length).toBeGreaterThan(0);
    await tick();

    vi.advanceTimersByTime(100_000);
    // The app's shared threads keep their own 30 seconds, and their work leaves Help's alone.
    const echoes: EchoThread[] = [];
    const shared = createThreadPool(() => (echoes.push(new EchoThread()), echoes.at(-1)!), { size: 1 });
    await expect(shared.run<ThreadTask<string, string>>('echo', { bytes: 1, prepare: () => ({ value: 'unrelated' }) })).resolves.toBe(
      'unrelated'
    );
    await service.list('en');
    await service.read('importing.wordpress#existing-project', 'en');
    await tick();

    vi.advanceTimersByTime(THREAD_IDLE_MS);
    await tick();
    expect(echoes[0].terminated).toBe(1);
    expect(threads[0].terminated).toBe(0);
    // 179 seconds, and the last millisecond before 180.
    vi.advanceTimersByTime(179_000 - 100_000 - THREAD_IDLE_MS);
    await tick();
    expect(threads[0].terminated).toBe(0);
    vi.advanceTimersByTime(999);
    await tick();
    expect(threads[0].terminated).toBe(0);
    vi.advanceTimersByTime(1);
    await tick();
    expect(threads[0].terminated).toBe(1);
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS * 3);
    await tick();
    expect(threads[0].terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);

    // Reading the section that was read while the thread was up (#5811), once it has gone, starts no thread, loads
    // nothing of search's again and reads only what any reading does.
    const readFrom = mainReads.length;
    await expect(service.read('importing.wordpress#existing-project', 'en')).resolves.toMatchObject({
      status: 'ok',
      section: { ref: 'importing.wordpress#existing-project' }
    });
    await tick();
    expect(mainReads.slice(readFrom).sort()).toEqual([FILE.manifest, FILE.content].sort());
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(counts).toMatchObject({ keyword: 1, semantic: 1 });
    expect(vi.getTimerCount()).toBe(0);

    // The next search starts a clean thread, which loads once and finds the same.
    await expect(service.search(q('wordpress'))).resolves.toEqual(first);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(counts).toMatchObject({ keyword: 2, semantic: 2 });
    shared.stop();
  });

  it('never ends during a long search or while searches wait, and counts idle time from the end of the last', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service, threads, spawn } = setup();
    await service.search(q('pictures'));
    threads[0].holdReplies = true;
    const long = service.search(q('wordpress'));
    vi.advanceTimersByTime(100_000);
    await tick();
    const queued = service.search(q('backup'));
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS * 2);
    await tick();
    expect(threads[0].terminated).toBe(0);
    expect(await settled(long)).toBe('pending');

    // The long one answered, and the waiting one sent straight after, taking a minute: its idle time starts at its
    // end, not when it was sent.
    threads[0].release();
    await expect(long).resolves.toEqual(expected('wordpress'));
    await tick();
    expect(asked(threads[0])).toEqual(['pictures', 'wordpress', 'backup']);
    vi.advanceTimersByTime(60_000);
    await tick();
    expect(threads[0].terminated).toBe(0);

    threads[0].holdReplies = false;
    threads[0].release();
    await expect(queued).resolves.toEqual(expected('backup'));
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS - 1);
    await tick();
    expect(threads[0].terminated).toBe(0);
    vi.advanceTimersByTime(1);
    await tick();
    expect(threads[0].terminated).toBe(1);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('at the deadline, keeps a thread a search reaches first, and starts another only once one already ending has exited', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service, threads, spawn, counts } = setup();
    const first = await service.search(q('wordpress'));
    expect(first.length).toBeGreaterThan(0);
    await tick();

    // A search a millisecond before the deadline: the same thread, and the idle time counts again from its end.
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS - 1);
    await expect(service.search(q('wordpress'))).resolves.toEqual(first);
    await tick();
    vi.advanceTimersByTime(1);
    await tick();
    expect(threads[0].terminated).toBe(0);
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS - 2);
    await tick();
    expect(threads[0].terminated).toBe(0);

    // The deadline first: the thread is told to end, and is slow to.
    threads[0].holdExit = true;
    vi.advanceTimersByTime(1);
    await tick();
    expect(threads[0].terminated).toBe(1);
    const late = service.search(q('wordpress'));
    await tick();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(asked(threads[0])).toHaveLength(2);
    expect(await settled(late)).toBe('pending');

    threads[0].exit();
    await expect(late).resolves.toEqual(first);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(counts).toMatchObject({ keyword: 2, semantic: 2 });
    expect(threads[0].terminated).toBe(1);
  });

  it('drops a search given up while it waits for an ending thread, starting nothing for it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service, threads, spawn, counts } = setup();
    await service.search(q('pictures'));
    await tick();
    threads[0].holdExit = true;
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS);
    await tick();
    expect(threads[0].terminated).toBe(1);

    const a = new AbortController();
    const gone = service.search(q('wordpress'), { signal: a.signal });
    await tick();
    a.abort();
    await expect(gone).rejects.toMatchObject({ name: 'AbortError' });
    // Asked for again after it was given up: a search of its own, not the one taken back.
    const b = new AbortController();
    const again = service.search(q('wordpress'), { signal: b.signal });
    await tick();
    b.abort();
    await expect(again).rejects.toMatchObject({ name: 'AbortError' });
    threads[0].exit();
    await tick();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(counts).toMatchObject({ keyword: 1, searched: ['pictures'] });

    // One given up with another behind it: the new thread gets only the other.
    threads[0].holdExit = false;
    await service.search(q('pictures'));
    await tick();
    threads[1].holdExit = true;
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS);
    await tick();
    const c = new AbortController();
    const dropped = service.search(q('wordpress'), { signal: c.signal });
    const kept = service.search(q('backup'));
    await tick();
    c.abort();
    await expect(dropped).rejects.toMatchObject({ name: 'AbortError' });
    threads[1].exit();
    await expect(kept).resolves.toEqual(expected('backup'));
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(asked(threads[2])).toEqual(['backup']);
  });
  it('sends a search asked for again just after it was taken back as one of its own', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service, threads, spawn } = setup();
    await service.search(q('pictures'));
    await tick();
    threads[0].holdExit = true;
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS);
    await tick();
    const a = new AbortController();
    const gone = service.search(q('wordpress'), { signal: a.signal });
    await tick();
    // Asked again before the one taken back has been put away: it must not join it.
    a.abort();
    const again = service.search(q('wordpress'));
    await expect(gone).rejects.toMatchObject({ name: 'AbortError' });
    threads[0].exit();
    await tick();
    expect(await settled(again)).toBe('resolved');
    await expect(again).resolves.toEqual(expected('wordpress'));
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(asked(threads[1])).toEqual(['wordpress']);
  });
});

describe('giving up', () => {
  it('answers a caller who gives up at once, and the rest with the hits, without ending the thread', async () => {
    const { service, threads } = setup();
    await service.search(q('pictures'));
    threads[0].holdReplies = true;
    const a = new AbortController();
    const b = new AbortController();
    const first = service.search(q('wordpress'), { signal: a.signal });
    const same = service.search(q('wordpress'), { signal: b.signal });
    const third = service.search(q('wordpress'));
    await tick();

    a.abort(new Error('typed on'));
    await expect(first).rejects.toThrow('typed on');
    b.abort();
    await expect(same).rejects.toMatchObject({ name: 'AbortError' });
    threads[0].release();
    await expect(third).resolves.toEqual(expected('wordpress'));
    expect(threads[0].terminated).toBe(0);
    expect(asked(threads[0])).toEqual(['pictures', 'wordpress']);
    expect(getEventListeners(a.signal, 'abort')).toHaveLength(0);
    expect(getEventListeners(b.signal, 'abort')).toHaveLength(0);
  });

  it('finishes a search nobody waits for on its thread, and gives its hits to whoever asks for it meanwhile', async () => {
    const { service, threads, counts } = setup();
    await service.search(q('pictures'));
    threads[0].holdReplies = true;
    const a = new AbortController();
    const gone = service.search(q('wordpress'), { signal: a.signal });
    await tick();
    a.abort();
    await expect(gone).rejects.toMatchObject({ name: 'AbortError' });

    const later = service.search(q('wordpress'));
    threads[0].release();
    await expect(later).resolves.toEqual(expected('wordpress'));
    expect(counts.searched).toEqual(['pictures', 'wordpress']);
    expect(threads[0].terminated).toBe(0);
  });

  it('sends only the last of a run of keystrokes, each given up for the next, to one thread', async () => {
    const { service, threads, spawn, counts } = setup();
    let controller: AbortController | null = null;
    const typed: Array<Promise<HelpSearchHit[]>> = [];
    for (const text of ['w', 'wo', 'wor', 'word', 'wordp', 'wordpress']) {
      controller?.abort();
      controller = new AbortController();
      typed.push(service.search(q(text), { signal: controller.signal }));
    }
    const results = await Promise.allSettled(typed);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected', 'rejected', 'fulfilled']);
    expect(results.at(-1)).toEqual({ status: 'fulfilled', value: expected('wordpress') });
    // Each was given up before its thread had it, so none but the last was ever sent.
    expect(counts).toEqual({ keyword: 1, semantic: 1, searched: ['wordpress'] });
    expect(asked(threads[0])).toEqual(['wordpress']);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(threads[0].terminated).toBe(0);
  });

  it('lets a keystroke its thread already has finish there, and sends the last after it', async () => {
    const { service, threads, spawn, counts, control } = setup();
    control.hold = deferred();
    const first = new AbortController();
    const typed = [service.search(q('w'), { signal: first.signal })];
    await tick();
    expect(asked(threads[0])).toEqual(['w']);
    let controller = first;
    for (const text of ['wo', 'wor', 'wordpress']) {
      controller.abort();
      controller = new AbortController();
      typed.push(service.search(q(text), { signal: controller.signal }));
    }
    control.hold.resolve();
    const results = await Promise.allSettled(typed);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected', 'fulfilled']);
    expect(counts).toEqual({ keyword: 1, semantic: 1, searched: ['w', 'wordpress'] });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(threads[0].terminated).toBe(0);
  });

  it('refuses a new search while the line is full, lets a caller join one in it, and frees a place when one is given up', async () => {
    expect(HELP_SEARCH_QUEUE_LIMIT).toBe(8);
    const { service, threads } = setup({ queueLimit: 2 });
    await service.search(q('pictures'));
    threads[0].holdReplies = true;
    const running = service.search(q('wordpress'));
    const one = service.search(q('backup'));
    const two = new AbortController();
    const given = service.search(q('saved versions'), { signal: two.signal });
    await expect(service.search(q('branch'))).rejects.toMatchObject({ name: 'HelpServiceError', code: 'queue-full' });
    // Already in line, or already running: joined, not refused.
    const joined = service.search(q('backup'));
    const rejoined = service.search(q('wordpress'));

    two.abort();
    await expect(given).rejects.toMatchObject({ name: 'AbortError' });
    const branch = service.search(q('branch'));
    // An omitted limit, ten and NaN are each a search of their own.
    await expect(service.search(q('backup', { limit: 10 }))).rejects.toMatchObject({ code: 'queue-full' });
    await expect(service.search(q('backup', { limit: Number.NaN }))).rejects.toMatchObject({ code: 'queue-full' });

    threads[0].holdReplies = false;
    threads[0].release();
    await expect(Promise.all([running, one, joined, rejoined, branch])).resolves.toEqual([
      expected('wordpress'),
      expected('backup'),
      expected('backup'),
      expected('wordpress'),
      expected('branch')
    ]);
    expect(asked(threads[0])).toEqual(['pictures', 'wordpress', 'backup', 'branch']);
  });

  it('keeps a waiting search in line while anyone still waits for it, and takes its listener off when answered', async () => {
    const { service, threads } = setup();
    await service.search(q('pictures'));
    threads[0].holdReplies = true;
    const running = service.search(q('wordpress'));
    const a = new AbortController();
    const b = new AbortController();
    const leaving = service.search(q('backup', { limit: 2 }), { signal: a.signal });
    const staying = service.search(q('backup', { limit: 2 }), { signal: b.signal });
    a.abort();
    await expect(leaving).rejects.toMatchObject({ name: 'AbortError' });
    threads[0].holdReplies = false;
    threads[0].release();
    await expect(running).resolves.toEqual(expected('wordpress'));
    const hits = await staying;
    expect(hits).toEqual(searchHelp(HELP_BUNDLE, q('backup', { limit: 2 })));
    expect(hits.length).toBeLessThanOrEqual(2);
    expect(threads[0].requests.at(-1)?.input).toMatchObject({ query: { text: 'backup', limit: 2 } });
    expect(getEventListeners(b.signal, 'abort')).toHaveLength(0);
  });

  it('holds eight searches in line by default, beside the one running, and sends the first straight away when it holds none', async () => {
    const full = setup();
    await full.service.search(q('pictures'));
    full.threads[0].holdReplies = true;
    const running = full.service.search(q('wordpress'));
    const line = Array.from({ length: HELP_SEARCH_QUEUE_LIMIT }, (_, i) => full.service.search(q(`backup ${i}`)));
    await expect(full.service.search(q('branch'))).rejects.toMatchObject({ code: 'queue-full' });
    full.threads[0].holdReplies = false;
    full.threads[0].release();
    await Promise.all([running, ...line]);

    const none = setup({ queueLimit: 0 });
    none.control.hold = deferred();
    const first = none.service.search(q('wordpress'));
    await expect(none.service.search(q('backup'))).rejects.toMatchObject({ code: 'queue-full' });
    none.control.hold.resolve();
    await expect(first).resolves.toEqual(expected('wordpress'));
  });

  it('reads the query once, before anything else, so stopping Help from inside it answers the search', async () => {
    const { service, spawn } = setup();
    const query = {
      locale: 'en' as const,
      get text() {
        service.stop();
        return 'backup';
      }
    };
    await expect(service.search(query)).rejects.toMatchObject({ code: 'stopped' });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('refuses a search whose signal has already aborted, starting nothing', async () => {
    const { service, spawn } = setup();
    const reason = new Error('already gone');
    await expect(service.search(q('wordpress'), { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe('failure', () => {
  it('ends a thread whose search failed before the next search can reach it, even one nobody waited for', async () => {
    const { service, threads, spawn, counts, control } = setup();
    control.fail = 1;
    control.hold = deferred();
    const a = new AbortController();
    const failing = service.search(q('wordpress'), { signal: a.signal });
    const next = service.search(q('backup'));
    await tick();
    a.abort();
    await expect(failing).rejects.toMatchObject({ name: 'AbortError' });

    control.hold.resolve();
    await expect(next).resolves.toEqual(expected('backup'));
    expect(threads[0].terminated).toBe(1);
    expect(asked(threads[0])).toEqual(['wordpress']);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(asked(threads[1])).toEqual(['backup']);
    // The failed load is not tried again for the search that failed.
    expect(counts).toEqual({ keyword: 2, semantic: 1, searched: ['backup'] });
  });

  it('answers a failed load as Help being unavailable, and the next search loads again on a clean thread', async () => {
    const { service, threads, spawn, counts, control } = setup();
    control.fail = 1;
    await expect(service.search(q('wordpress'))).rejects.toMatchObject({ name: 'HelpServiceError', code: 'unavailable' });
    await tick();
    expect(threads[0].terminated).toBe(1);
    await expect(service.search(q('wordpress'))).resolves.toEqual(expected('wordpress'));
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(counts).toMatchObject({ keyword: 2, semantic: 1 });
  });

  it('answers a search whose thread crashed as unavailable, ignores what that thread sends after, and starts another', async () => {
    const { service, threads, spawn } = setup();
    await service.search(q('pictures'));
    threads[0].holdReplies = true;
    const crashed = service.search(q('wordpress'));
    const after = service.search(q('backup'));
    await tick();
    // It fails, its answer arrives after that, and only then does it exit.
    threads[0].holdExit = true;
    threads[0].emit('error', new Error('out of memory'));
    threads[0].release();
    await expect(crashed).rejects.toMatchObject({ code: 'unavailable' });
    await tick();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(await settled(after)).toBe('pending');
    threads[0].exit();
    await expect(after).resolves.toEqual(expected('backup'));
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(threads[0].terminated).toBe(1);
    expect(asked(threads[1])).toEqual(['backup']);
  });

  it('answers a missing or damaged bundle as unavailable, and searches again once it is back', async () => {
    const { service, files, spawn } = setup({ missing: [FILE.index] });
    const install = (parts?: Parameters<typeof helpFiles>[0]) => {
      for (const [path, text] of installed(parts)) files.set(path, text);
    };
    await expect(service.search(q('wordpress'))).rejects.toMatchObject({ code: 'unavailable' });
    // Browsing never needs the index.
    await expect(service.read('importing.wordpress', 'en')).resolves.toMatchObject({ status: 'ok' });
    install({ index: JSON.stringify({ docs: [] }) });
    await expect(service.search(q('wordpress'))).rejects.toMatchObject({ code: 'unavailable' });
    install();
    await expect(service.search(q('wordpress'))).resolves.toEqual(expected('wordpress'));
    expect(spawn).toHaveBeenCalledTimes(3);

    const unreadable = async () => {
      await expect(service.list('en')).rejects.toMatchObject({ name: 'HelpServiceError', code: 'unavailable' });
      await expect(service.read('importing.wordpress', 'en')).rejects.toMatchObject({ name: 'HelpServiceError', code: 'unavailable' });
    };
    for (const missing of [FILE.content, FILE.manifest]) {
      files.delete(missing);
      await unreadable();
      install();
    }
    // Content with no English, which every article is written in first, or not content at all: damaged, not an empty Help.
    for (const content of [
      '{"locales":[]}',
      '{"locales":[{"locale":"ar","articles":[]}]}',
      '{"locales":[{"locale":"en","articles":7}]}',
      '{"locales":'
    ]) {
      install({ content });
      await unreadable();
      // Nor a search with no match, from a thread that loads it.
      const fresh = setup();
      for (const [path, text] of installed({ content })) fresh.files.set(path, text);
      await expect(fresh.service.search(q('wordpress'))).rejects.toMatchObject({ code: 'unavailable' });
    }
    // Changed since it was built, to the same size: not what the manifest names.
    install();
    files.set(FILE.content, files.get(FILE.content)!.replace('WordPress', 'WordPrezz'));
    await unreadable();
    install();
    await expect(service.read('importing.wordpress', 'en')).resolves.toMatchObject({ status: 'ok' });
  });

  it('answers Help left from another Studio version as unavailable, to browse and to search', async () => {
    const { service } = setup({ resources: { ...RESOURCES, appVersion: '2.0.0' } });
    await expect(service.list('en')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(service.read('importing.wordpress', 'en')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(service.search(q('wordpress'))).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('the search task on its thread', () => {
  it('refuses a bundle whose lists aren’t lists when it loads, rather than searching it', async () => {
    const read = (index: unknown) => {
      const files = installed({ index: JSON.stringify(index) });
      return async (path: string) => files.get(path)!;
    };
    const good = HELP_BUNDLE.index;
    await expect(loadHelpEngine(RESOURCES, { readText: read(good) })).resolves.toBeDefined();
    for (const damaged of [
      { ...good, postings: good.postings.map(() => ({ length: Number.MAX_SAFE_INTEGER })) },
      { ...good, labelDocs: good.labelDocs.map(() => ({ length: 3 })) },
      { ...good, docs: [null] },
      { ...good, terms: undefined }
    ])
      await expect(loadHelpEngine(RESOURCES, { readText: read(damaged) })).rejects.toThrow('index.json is not Help index data');
  });

  it('keys what it loaded by folder and version, and a failed load leaves the one that replaced it alone', async () => {
    const pending: Array<(ok: boolean) => void> = [];
    const task = createHelpSearchTask(
      ({ dir, appVersion }) =>
        new Promise((resolve, reject) =>
          pending.push((ok) =>
            ok
              ? resolve({ search: (query) => [{ ref: `${dir} ${appVersion}`, text: query.text }] as unknown as HelpSearchHit[] })
              : reject(new Error('damaged'))
          )
        )
    );
    const input = (text: string, resources: Partial<HelpResources> = {}): HelpSearchInput => ({
      resources: { ...RESOURCES, ...resources },
      query: q(text)
    });
    const old = task(input('a'));
    const replaced = task(input('b', { dir: '/elsewhere' }));
    expect(pending).toHaveLength(2);
    pending[0](false);
    await expect(old).rejects.toThrow('damaged');
    pending[1](true);
    await expect(replaced).resolves.toEqual({ value: [{ ref: `/elsewhere ${HELP_VERSION}`, text: 'b' }] });
    await expect(task(input('c', { dir: '/elsewhere' }))).resolves.toEqual({ value: [{ ref: `/elsewhere ${HELP_VERSION}`, text: 'c' }] });
    expect(pending).toHaveLength(2);
    const newer = task(input('d', { dir: '/elsewhere', appVersion: '2.0.0' }));
    expect(pending).toHaveLength(3);
    pending[2](true);
    await expect(newer).resolves.toEqual({ value: [{ ref: '/elsewhere 2.0.0', text: 'd' }] });
  });

  it('shares one load among searches, forgets a load that failed, and loads again for a bundle somewhere else', async () => {
    let loads = 0;
    let fail = true;
    const engine = (resources: HelpResources) => ({
      search: (query: HelpSearchQuery) => [{ ref: resources.dir, text: query.text }] as unknown as HelpSearchHit[]
    });
    const task = createHelpSearchTask(async (resources) => {
      loads++;
      await Promise.resolve();
      if (fail) throw new Error('damaged');
      return engine(resources);
    });
    const input = (text: string, dir = RESOURCES.dir): HelpSearchInput => ({ resources: { ...RESOURCES, dir }, query: q(text) });
    const failed = await Promise.allSettled([task(input('a')), task(input('b'))]);
    expect(failed.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(loads).toBe(1);
    fail = false;
    await expect(Promise.all([task(input('c')), task(input('d'))])).resolves.toEqual([
      { value: [{ ref: RESOURCES.dir, text: 'c' }] },
      { value: [{ ref: RESOURCES.dir, text: 'd' }] }
    ]);
    expect(loads).toBe(2);
    await expect(task(input('e', '/elsewhere'))).resolves.toEqual({ value: [{ ref: '/elsewhere', text: 'e' }] });
    expect(loads).toBe(3);
  });
});

describe('reading several sections at once', () => {
  it('reads the files once for an article’s sections asked for together, and again for a later request (#5809)', async () => {
    const { service, mainReads, files, spawn } = setup();
    const together = await Promise.all([
      service.read('importing.wordpress', 'en'),
      service.read('importing.wordpress#existing-project', 'ar'),
      service.list('en')
    ]);
    expect(together[0]).toMatchObject({ status: 'ok', section: { ref: 'importing.wordpress' } });
    expect(together[1]).toMatchObject({ status: 'ok', section: { ref: 'importing.wordpress#existing-project' } });
    expect(together[2].map((s) => s.ref)).toContain('importing.wordpress#existing-project');
    // The manifest and the content.
    expect(mainReads).toHaveLength(2);
    await service.list('en');
    expect(mainReads).toHaveLength(4);
    // A reading that failed is not kept for the next.
    const kept = new Map(files);
    files.clear();
    await expect(Promise.allSettled([service.list('en'), service.list('en')])).resolves.toMatchObject([
      { status: 'rejected', reason: { code: 'unavailable' } },
      { status: 'rejected', reason: { code: 'unavailable' } }
    ]);
    // One failed look for the manifest, for the two of them.
    expect(mainReads).toHaveLength(5);
    for (const [path, text] of kept) files.set(path, text);
    await expect(service.list('en')).resolves.not.toHaveLength(0);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe('quitting', () => {
  it('while Help is being read, answers the read as stopped', async () => {
    const files = installed();
    const held = deferred();
    const { service } = setup({ readText: (path) => held.promise.then(() => files.get(path)!) });
    const reading = Promise.allSettled([service.list('en'), service.read('importing.wordpress', 'en')]);
    service.stop();
    held.resolve();
    for (const r of await reading) expect(r).toMatchObject({ status: 'rejected', reason: { code: 'stopped' } });
  });

  it('during a first load, answers every search as stopped, ends the thread once and starts nothing after', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service, threads, spawn, control } = setup();
    control.hold = deferred();
    const signal = new AbortController().signal;
    const loading = service.search(q('wordpress'), { signal });
    const queued = service.search(q('backup'), { signal });
    await tick();
    service.stop();
    await expect(loading).rejects.toMatchObject({ name: 'HelpServiceError', code: 'stopped' });
    await expect(queued).rejects.toMatchObject({ code: 'stopped' });
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);

    control.hold.resolve();
    await tick();
    expect(threads[0].terminated).toBe(1);
    await expect(service.search(q('wordpress'))).rejects.toMatchObject({ code: 'stopped' });
    await expect(service.list('en')).rejects.toMatchObject({ code: 'stopped' });
    await expect(service.read('importing.wordpress', 'en')).rejects.toMatchObject({ code: 'stopped' });
    service.stop();
    vi.advanceTimersByTime(HELP_SEARCH_IDLE_MS * 2);
    await tick();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(asked(threads[0])).toEqual(['wordpress']);
    expect(threads[0].terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('while idle, ends the thread at once and leaves no timer behind', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service, threads } = setup();
    await service.search(q('wordpress'));
    await tick();
    expect(vi.getTimerCount()).toBe(1);
    service.stop();
    await tick();
    expect(threads[0].terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
