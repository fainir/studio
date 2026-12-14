/** A Help search thread for tests that count, hold back or fail what a real one does (help-service.test.ts, help-requests.test.ts). */
import { createHelpSearchTask, type HelpEngineLoader } from '../../../src/main/help/engine';
import type { ThreadHandle } from '../../../src/main/thread-pool';
import type { ThreadReply, ThreadRequest, ThreadTask } from '../../../src/main/thread-protocol';
import { serveTasks } from '../../../src/main/thread-service';

/**
 * A task thread in process: the app's own service (thread-service.ts) answering with the real search task, built for
 * this thread alone, so what it loads lives exactly as long as it does. Its answers can be held back (a long search),
 * and so can its exit (a thread slow to end).
 */
export class HelpThread implements ThreadHandle {
  readonly requests: ThreadRequest[] = [];
  terminated = 0;
  exited = false;
  holdReplies = false;
  holdExit = false;
  private held: ThreadReply[] = [];
  private listeners = new Map<string, Array<(value: never) => void>>();
  private serve: (request: ThreadRequest) => void = () => undefined;

  constructor(load: HelpEngineLoader) {
    const task = createHelpSearchTask(load) as ThreadTask<unknown, unknown>;
    serveTasks(
      {
        on: (_event: 'message', listener: (request: ThreadRequest) => void) => (this.serve = listener),
        postMessage: (reply) => {
          if (this.exited) return;
          if (this.holdReplies) this.held.push(reply);
          else this.emit('message', reply);
        }
      },
      (name) => (name === 'help-search' ? Promise.resolve(task) : undefined)
    );
  }
  postMessage(request: ThreadRequest) {
    // Copied as a real thread's message is, and read on the thread's own turn.
    const copy = structuredClone(request);
    this.requests.push(copy);
    queueMicrotask(() => this.serve(copy));
  }
  /** Send the answers held back. */
  release() {
    for (const reply of this.held.splice(0)) this.emit('message', reply);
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
    if (!this.holdExit) this.exit();
    return Promise.resolve(1);
  }
  exit() {
    if (this.exited) return;
    this.exited = true;
    queueMicrotask(() => this.emit('exit', 1));
  }
}
