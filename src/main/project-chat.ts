/**
 * The project assistant and all its editing tools. Welcome has a separate, smaller chat about starting a site.
 * Keep the project tools out of that window until a conversation actually needs them. The same instance follows
 * subsequent openings, as before, with its runs stopped and reset by the controller.
 */
import type { Orchestrator, OrchestratorDeps } from '@agent/orchestrator';

export function projectChat(opening: () => string | null, deps: OrchestratorDeps) {
  let current: Orchestrator | undefined;
  // import() shares the module, including concurrent first requests. Check the opening in the same turn that
  // dispatches the request. It may have changed even between the import resolving and the request resuming.
  function prepare(): Promise<() => void> | undefined {
    if (current) return;
    const key = opening();
    return import('./project-chat-entry').then(({ Orchestrator }) => () => {
      if (key !== opening()) throw new Error('The project changed while loading the conversation.');
      current ??= new Orchestrator(deps);
    });
  }

  function ready() {
    if (!current) throw new Error('The project assistant has not loaded.');
    return current;
  }

  return {
    /** Passed to handle() for conversation requests. */
    prepare,
    /** For a stop, reset or busy check. None of those need to load an idle assistant. */
    get current() {
      return current;
    },
    /** In a handler that waited for prepare(). */
    get ready() {
      return ready();
    },
    /** The same wait for a request from a live session or a history change. */
    async run<T>(fn: (chat: Orchestrator) => Promise<T>): Promise<T> {
      const wait = prepare();
      if (wait) {
        const finish = await wait;
        finish();
      }
      return fn(ready());
    }
  };
}
