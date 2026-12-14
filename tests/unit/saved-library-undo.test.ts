import { beforeEach, describe, expect, it, vi } from 'vitest';

// The personal library's removal and its notice (#6053), as both Insert and Components run them, through a stand-in
// for the preload bridge. The project's own undo is there only to show that it is never called.
const project = {
  removeSavedComponent: vi.fn(),
  restoreSavedComponent: vi.fn(),
  undo: vi.fn(),
  undoEntry: vi.fn()
};
vi.stubGlobal('window', { builder: { project, ai: { stop: async () => {} } } });

// DOM code, outside this test project's types: loaded by a path the type checker does not follow.
interface Toast {
  text: string;
  kind: string;
  action?: { label: string; run: () => void; undoes?: unknown; opening?: string };
}
const load = (path: string) => import(/* @vite-ignore */ path);
const { removeFromLibrary } = (await load('../../src/renderer/src/lib/saved-components')) as {
  removeFromLibrary: (e: { id: string; digest: string; name: string }) => Promise<boolean>;
};
const { getState, setState } = (await load('../../src/renderer/src/store')) as {
  getState: () => { toasts: Toast[]; libraryVersion: number };
  setState: (p: { toasts: Toast[] }) => void;
};

const entry = { id: 'sc_museum0000', digest: 'a'.repeat(24), name: 'Museum invitation' };
const last = () => getState().toasts.at(-1)!;

beforeEach(() => {
  vi.resetAllMocks();
  setState({ toasts: [] });
});

/** Remove the entry, press its notice's Undo, and wait for what that says. */
async function removeAndUndo() {
  project.removeSavedComponent.mockResolvedValue('removed');
  const before = getState().libraryVersion;
  expect(await removeFromLibrary(entry)).toBe(true);
  expect(getState().libraryVersion).toBe(before + 1);
  const notice = last();
  expect(notice).toMatchObject({ kind: 'info', action: { label: 'Undo' } });
  // About the library, in no project: it holds whichever project is open, and whatever that project undoes.
  expect(notice.action!.undoes).toBeUndefined();
  expect(notice.action!.opening).toBeUndefined();
  const listed = getState().libraryVersion;
  notice.action!.run();
  await vi.waitFor(() => expect(last()).not.toBe(notice));
  expect(project.restoreSavedComponent).toHaveBeenCalledExactlyOnceWith(entry.id, entry.digest);
  expect(getState().libraryVersion).toBe(listed + 1);
  expect(project.undo).not.toHaveBeenCalled();
  expect(project.undoEntry).not.toHaveBeenCalled();
  return last();
}

describe('removing a component from the personal library', () => {
  it('offers an Undo that puts back the copy removed', async () => {
    project.restoreSavedComponent.mockResolvedValue('restored');
    expect(await removeAndUndo()).toMatchObject({ kind: 'info', text: 'Put Museum invitation back in your library.' });
  });

  it('says when the component was saved again meanwhile, or could not be put back', async () => {
    project.restoreSavedComponent.mockResolvedValue('changed');
    expect(await removeAndUndo()).toMatchObject({ kind: 'info', text: expect.stringMatching(/saved to your library again/) });
    project.restoreSavedComponent.mockReset().mockResolvedValue('gone');
    expect(await removeAndUndo()).toMatchObject({ kind: 'error', text: 'Museum invitation couldn’t be put back in your library.' });
    expect(last().action).toBeUndefined();
    project.restoreSavedComponent.mockReset().mockRejectedValue(new Error('disk full'));
    expect(await removeAndUndo()).toMatchObject({
      kind: 'error',
      text: expect.stringMatching(/disk full/),
      action: { label: 'Try again' }
    });
    // Tried again once there is room, it goes back.
    project.restoreSavedComponent.mockReset().mockResolvedValue('restored');
    const failed = last();
    failed.action!.run();
    await vi.waitFor(() => expect(last()).not.toBe(failed));
    expect(project.restoreSavedComponent).toHaveBeenCalledExactlyOnceWith(entry.id, entry.digest);
    expect(last().text).toBe('Put Museum invitation back in your library.');
  });

  it('offers no Undo when nothing was removed', async () => {
    project.removeSavedComponent.mockResolvedValue('changed');
    expect(await removeFromLibrary(entry)).toBe(false);
    expect(last().action).toBeUndefined();
    project.removeSavedComponent.mockRejectedValue(new Error('read-only disk'));
    expect(await removeFromLibrary(entry)).toBe(false);
    expect(last()).toMatchObject({ kind: 'error', text: expect.stringMatching(/couldn’t be removed.*read-only disk/) });
    expect(last().action).toBeUndefined();
  });
});
