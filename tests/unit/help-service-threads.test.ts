/**
 * Studio Help search on real task threads (#5803): the app's thread options, the search task run from source and a
 * short idle time. Searches asked at once start one thread, which loads once; once idle for that time the thread really
 * exits, and the next search starts another, which loads once and finds the same; quitting ends a thread at once; and
 * the app's own task module answers from a bundle's files.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { searchHelp } from '@shared/help-docs/search';
import type { HelpSearchQuery } from '@shared/help-docs/types';
import type { HelpResources } from '../../src/main/help/engine';
import { createHelpService, type HelpService } from '../../src/main/help/service';
import { spawnThread } from '../../src/main/thread-pool';
import helpSearch from '../../src/main/thread-tasks/help-search';
import { HELP_BUNDLE, HELP_FILES } from './helpers/help-bundle';

const FIXTURE = resolve('tests/unit/fixtures/thread-help-worker.ts');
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

/** The test bundle's parts written out as files. */
function bundleFiles(): HelpResources {
  dir = mkdtempSync(join(tmpdir(), 'so-help-'));
  const resources = { catalogue: join(dir, 'catalogue.json'), content: join(dir, 'content.json'), index: join(dir, 'index.json') };
  for (const part of ['catalogue', 'content', 'index'] as const) writeFileSync(resources[part], HELP_FILES[part]);
  return resources;
}

/** A service on real threads of the fixture, counting their loads, and each thread's exit as it happens. */
function onThreads(idleMs: number) {
  const counts = new Int32Array(new SharedArrayBuffer(8));
  const threads: Worker[] = [];
  const exited: number[] = [];
  const s = createHelpService({
    resources: bundleFiles(),
    idleMs,
    spawn: () => {
      const t = spawnThread(FIXTURE, {
        execArgv: ['--import', 'tsx'],
        env: { TSX_TSCONFIG_PATH: resolve('tsconfig.node.json') },
        workerData: { counts: counts.buffer }
      }) as Worker;
      const n = threads.push(t) - 1;
      exits.push(new Promise((done) => t.once('exit', () => done(exited.push(n)))));
      return t;
    }
  });
  service = s;
  return { service: s, counts, threads, exited };
}

describe('Help search on real threads', () => {
  it('starts one thread for searches at once, which exits once idle, and the next search loads once on another', async () => {
    const { service, counts, threads, exited } = onThreads(IDLE_MS);
    const [wordpress, backup] = await Promise.all([service.search(q('wordpress')), service.search(q('backup'))]);
    const answered = performance.now();
    expect(wordpress.length).toBeGreaterThan(0);
    expect(wordpress).toEqual(searchHelp(HELP_BUNDLE, q('wordpress')));
    expect(backup).toEqual(searchHelp(HELP_BUNDLE, q('backup')));
    expect(threads).toHaveLength(1);
    expect([...counts]).toEqual([1, 1]);
    expect(exited).toEqual([]);

    await exits[0];
    // Not before its idle time (less the moment between the thread's answer and the search's).
    expect(performance.now() - answered).toBeGreaterThanOrEqual(IDLE_MS - 50);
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
    await exits[0];
    expect(exited).toEqual([0]);
  });

  it('runs the app’s own task, which loads the bundle from its files', async () => {
    await expect(helpSearch({ resources: bundleFiles(), query: q('saved versions') })).resolves.toEqual({
      value: searchHelp(HELP_BUNDLE, q('saved versions'))
    });
  });
});
