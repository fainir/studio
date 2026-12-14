/**
 * Studio Help search on real task threads (#5803): the app's thread options, the search task run from source and a
 * short idle time. Searches asked at once start one thread, which loads once; once idle for that time the thread really
 * exits, and the next search starts another, which loads once and finds the same; quitting ends a thread at once; and
 * the app's own task, found by its name as the built thread finds it, keeps what it loaded for its thread's life. Over
 * the real Help it searches by meaning (#5808), sends back only the hits, and leaves articles readable once it ends.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { searchHelp } from '@shared/help-docs/search';
import type { HelpSearchHit, HelpSearchQuery } from '@shared/help-docs/types';
import type { HelpResources } from '../../src/main/help/resources';
import { createHelpService, type HelpService } from '../../src/main/help/service';
import { spawnThread } from '../../src/main/thread-pool';
import helpSearch from '../../src/main/thread-tasks/help-search';
import { buildHelp } from '../../scripts/help-build';
import { HELP_BUNDLE, HELP_VERSION, helpFiles } from './helpers/help-bundle';

const FIXTURE = resolve('tests/unit/fixtures/thread-help-worker.ts');
/** A thread with the app's own tasks, each found by its module's name in src/main/thread-tasks. */
const APP_TASKS = resolve('tests/unit/fixtures/thread-tasks-worker.ts');
const IDLE_MS = 400;

const q = (text: string): HelpSearchQuery => ({ text, locale: 'en' });

let dir: string | null = null;
let service: HelpService | null = null;
const exits: Array<Promise<unknown>> = [];
afterEach(async () => {
  service?.stop();
  service = null;
  await Promise.all(exits.splice(0));
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

/** The test bundle written out as a build installs it. */
function bundleFiles(): HelpResources {
  dir = mkdtempSync(join(tmpdir(), 'so-help-'));
  for (const [name, text] of Object.entries(helpFiles())) writeFileSync(join(dir, name), text);
  return { dir, appVersion: HELP_VERSION };
}

/** A service on real threads of `worker`, counting their loads, and each thread's exit as it happens. */
function onThreads(idleMs: number, worker = FIXTURE, resources = bundleFiles()) {
  const counts = new Int32Array(new SharedArrayBuffer(8));
  const threads: Worker[] = [];
  const exited: number[] = [];
  /** Everything the threads send back, from their first message. */
  const sent: unknown[] = [];
  const s = createHelpService({
    resources,
    idleMs,
    spawn: () => {
      const t = spawnThread(worker, {
        execArgv: ['--import', 'tsx'],
        env: { TSX_TSCONFIG_PATH: resolve('tsconfig.node.json') },
        workerData: { counts: counts.buffer }
      }) as Worker;
      t.on('message', (message) => sent.push(message));
      const n = threads.push(t) - 1;
      exits.push(new Promise((done) => t.once('exit', () => done(exited.push(n)))));
      return t;
    }
  });
  service = s;
  return { service: s, resources, counts, threads, exited, sent };
}

describe('Help search on real threads', () => {
  it('starts one thread for searches at once, which exits once idle, and the next search loads once on another', async () => {
    const { service, counts, threads, exited } = onThreads(IDLE_MS);
    const [wordpress, backup] = await Promise.all([service.search(q('wordpress')), service.search(q('backup'))]);
    expect(wordpress.length).toBeGreaterThan(0);
    expect(wordpress).toEqual(searchHelp(HELP_BUNDLE, q('wordpress')));
    expect(backup).toEqual(searchHelp(HELP_BUNDLE, q('backup')));
    expect(threads).toHaveLength(1);
    expect([...counts]).toEqual([1, 1]);
    expect(exited).toEqual([]);

    // The exact idle time is proven on fake time (help-service.test.ts); here, that the thread really ends.
    await exits[0];
    expect(exited).toEqual([0]);
    expect(threads[0].threadId).toBe(-1);

    await expect(service.search(q('wordpress'))).resolves.toEqual(wordpress);
    expect(threads).toHaveLength(2);
    expect([...counts]).toEqual([2, 2]);
    await exits[1];
    expect(exited).toEqual([0, 1]);
  });

  it('ends a thread at once on quitting', async () => {
    const { service, threads, exited } = onThreads(600_000);
    await service.search(q('pictures'));
    expect(threads).toHaveLength(1);
    service.stop();
    // Long before its ten idle minutes.
    await Promise.race([exits[0], new Promise((done) => setTimeout(done, 10_000))]);
    expect(exited).toEqual([0]);
  });

  it('keeps what the app’s own task loaded for its thread’s life, and the next thread loads again', async () => {
    const { service, resources, threads } = onThreads(IDLE_MS, APP_TASKS);
    const versions = await service.search(q('saved versions'));
    expect(versions.length).toBeGreaterThan(0);
    expect(versions).toEqual(searchHelp(HELP_BUNDLE, q('saved versions')));
    // Gone from disk, and still searched: the thread has what it loaded.
    for (const name of Object.keys(helpFiles())) rmSync(join(resources.dir, name));
    await expect(service.search(q('saved versions'))).resolves.toEqual(versions);
    await expect(service.search(q('backup'))).resolves.toEqual(searchHelp(HELP_BUNDLE, q('backup')));
    expect(threads).toHaveLength(1);
    await exits[0];
    // A new thread loads again, and finds the files gone.
    await expect(service.search(q('saved versions'))).rejects.toMatchObject({ name: 'HelpServiceError', code: 'unavailable' });
    expect(threads).toHaveLength(2);
  });

  it('searches the real Help by meaning, repeatedly and after its thread has gone, and nothing but the hits leaves it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'so-help-'));
    const { files, assets } = buildHelp(undefined, '1.2.3');
    for (const [file, data] of [...files.map((f) => [f.file, f.text] as const), ...assets.map((a) => [a.file, a.bytes] as const)]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), data);
    }
    const { service, threads, sent } = onThreads(IDLE_MS, APP_TASKS, { dir, appVersion: '1.2.3' });
    const asked = ['bring across my old blog', 'do my WordPress plugins still work afterwards', 'Saved versions', 'WXR'];
    const rounds: unknown[] = [];
    const given: unknown[] = [];
    for (let round = 0; round < 2; round++) {
      const answers = [];
      for (const text of [...asked, ...asked]) {
        const hits = await service.search(q(text));
        given.push(hits);
        answers.push(hits.map((h) => h.ref));
      }
      expect(answers.slice(0, asked.length)).toEqual(answers.slice(asked.length));
      expect(answers[0]).toContain('importing.wordpress#existing-project');
      expect(answers[1]).toContain('importing.wordpress#pictures');
      expect(answers[2][0]).toBe('history.versions#saved-versions');
      rounds.push(answers);
      expect(threads).toHaveLength(round + 1);
      await exits[round];
      // With the index, the tokenizer and the tables all gone with the thread, articles read as they did.
      await expect(service.read('importing.wordpress#pictures', 'en')).resolves.toMatchObject({ status: 'ok' });
      expect(threads).toHaveLength(round + 1);
    }
    expect(rounds[1]).toEqual(rounds[0]);
    // Every reply is a job's answer, its hits and nothing beside them.
    expect(sent).toEqual(given.map((output) => ({ id: expect.any(Number), ok: true, output })));
    const fields = ['ref', 'locale', 'article', 'articleTitle', 'anchor', 'heading', 'rank', 'score', 'excerpt'];
    for (const hit of (given as HelpSearchHit[][]).flat()) {
      expect(fields).toEqual(expect.arrayContaining(Object.keys(hit)));
      expect(JSON.stringify(hit).length).toBeLessThan(1024);
    }
  });

  it('runs the app’s own task, which loads the bundle from its files', async () => {
    await expect(helpSearch({ resources: bundleFiles(), query: q('saved versions') })).resolves.toEqual({
      value: searchHelp(HELP_BUNDLE, q('saved versions'))
    });
  });
});
