/**
 * A Help search thread run from source (tests/unit/help-service-threads.test.ts): the app's own thread service and
 * search task, loading the keyword index from the bundle's files and then a stand-in for the semantic model. Each load
 * is counted in the shared counters the test hands over as `workerData`, which outlive the thread: the keyword index's
 * at 0, the stand-in's at 1.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { createHelpSearchTask, loadKeywordEngine } from '../../../src/main/help/engine';
import type { ThreadTask } from '../../../src/main/thread-protocol';
import { serveTasks, silenceOutput } from '../../../src/main/thread-service';

const counts = new Int32Array((workerData as { counts: SharedArrayBuffer }).counts);

const task = createHelpSearchTask(async (resources) => {
  Atomics.add(counts, 0, 1);
  const keyword = await loadKeywordEngine(resources);
  Atomics.add(counts, 1, 1);
  return keyword;
}) as ThreadTask<unknown, unknown>;

silenceOutput();
serveTasks(parentPort!, (name) => (name === 'help-search' ? Promise.resolve(task) : undefined));
