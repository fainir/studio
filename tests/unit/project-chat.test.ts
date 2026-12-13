import { describe, expect, it, vi } from 'vitest';
import type { OrchestratorDeps } from '@agent/orchestrator';
import { projectChat } from '../../src/main/project-chat';

// These requests need no provider. The constructor is the first use we're counting.
const { constructed, readThemeCodeWith, cachedCodeNames } = vi.hoisted(() => ({
  constructed: vi.fn(),
  readThemeCodeWith: vi.fn(),
  cachedCodeNames: vi.fn()
}));
vi.mock('@agent/theme-update', () => ({ readThemeCodeWith }));
vi.mock('../../src/main/code-names-cache', () => ({ cachedCodeNames }));
vi.mock('@agent/orchestrator', () => ({
  Orchestrator: class {
    constructor() {
      constructed();
    }
  }
}));

describe('loading the project assistant', () => {
  it('constructs nothing on a status check, and shares one instance between concurrent first requests and later ones', async () => {
    constructed.mockClear();
    const chat = projectChat(() => 'A', {} as OrchestratorDeps);
    expect(chat.current).toBeUndefined();
    expect(constructed).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([chat.run(async (agent) => agent), chat.run(async (agent) => agent)]);
    expect(constructed).toHaveBeenCalledTimes(1);
    expect(readThemeCodeWith).toHaveBeenCalledWith(cachedCodeNames);
    expect(readThemeCodeWith.mock.invocationCallOrder[0]).toBeLessThan(constructed.mock.invocationCallOrder[0]);
    expect(first).toBe(second);
    expect(chat.current).toBe(first);
    expect(chat.ready).toBe(first);
    // An active conversation admits a request synchronously, in particular a Stop or an answer.
    expect(chat.prepare()).toBeUndefined();
  });

  it('rejects the first request if its project changes during the import, and still answers for the new one', async () => {
    let key = 'A';
    const chat = projectChat(() => key, {} as OrchestratorDeps);
    const send = vi.fn(async () => 'sent');
    const waiting = chat.run(send);
    key = 'B';
    await expect(waiting).rejects.toThrow('project changed');
    expect(send).not.toHaveBeenCalled();
    expect(chat.current).toBeUndefined();
    await expect(chat.run(send)).resolves.toBe('sent');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('checks the opening at dispatch even if it changed after the import resolved', async () => {
    let key = 'A';
    const chat = projectChat(() => key, {} as OrchestratorDeps);
    const finish = await chat.prepare();
    key = 'B';
    expect(finish).toThrow('project changed');
    expect(chat.current).toBeUndefined();
  });
});
