/**
 * Where a Help section can take the person (#5812): only the destinations Studio knows, each where it belongs, and each
 * asked about again as it is followed and after every wait. Following one opens a place and stops: Import at WordPress,
 * Welcome's guide at WordPress, or History on Saved versions, in Help's place, focus going back to what opened Help.
 * Whatever stands in the way (a live session, a read-only project, View as, an import under way, an entry that couldn't
 * be saved, another dialog, Help closed or moved on, another project) leaves Help and the project as they were.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '@shared/api';
import { createStarterState } from '@catalogue/starters';

vi.stubGlobal('window', {
  builder: { project: { saveLocalState: async () => undefined, apply: () => new Promise(() => undefined) }, on: () => () => undefined },
  platform: 'darwin',
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  dispatchEvent: () => true
});
vi.stubGlobal('document', { querySelector: () => null, getElementById: () => null, activeElement: null });
vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0));

const load = (path: string) => import(/* @vite-ignore */ path);
type Modal = Record<string, unknown> | null;
const store = (await load('../../src/renderer/src/store')) as {
  getState: () => { modal: Modal; toasts: unknown[] };
  setState: (p: Record<string, unknown>) => void;
  confirmDialog: (req: { title: string; message: string; key?: string }) => Promise<boolean | null>;
  withdrawConfirm: (key: string) => void;
};
const { openDialogs } = (await load('../../src/renderer/src/components/ui')) as { openDialogs: unknown[] };
const { setOpenWriter } = (await load('../../src/renderer/src/lib/post-draft')) as {
  setOpenWriter: (flush: () => Promise<boolean>, all?: () => Promise<boolean>) => () => void;
};
type Block = 'host' | 'readOnly' | 'viewAs' | 'busy' | 'unsaved' | 'dialog' | 'gone' | null;
type Surface = 'welcome' | 'project' | 'viewer';
interface Context {
  surface: Surface;
  opener: unknown;
  replacing: Modal;
  still: () => boolean;
  openWelcomeGuide?: (platform: string, opener: unknown) => boolean;
}
const { offeredDestination, destinationBlocked, followDestination } = (await load('../../src/renderer/src/lib/help-destinations')) as {
  offeredDestination: (names: unknown, surface: Surface) => string | null;
  destinationBlocked: (name: string, surface: Surface, s: unknown) => Block;
  followDestination: (name: unknown, ctx: Context) => Promise<Block>;
};

const settle = () => new Promise((r) => setTimeout(r, 0));
/** A promise and the way to settle it, so a save can be held while the test changes what is around it. */
function held<T>() {
  let settleIt!: (v: T) => void;
  const promise = new Promise<T>((r) => (settleIt = r));
  return { promise, settle: settleIt };
}

const OPENER = { id: 'what opened Help' };
/** Help, open, as its dialog is: the store's modal, and the one dialog on screen. */
let help: Modal;
let helpDialog: object;
const project = (key = 'w#1') =>
  ({ state: createStarterState('business', 'Test', false), revision: 1, workspaceKey: key }) as unknown as ProjectSnapshot;
const ctx = (over: Partial<Context> = {}): Context => ({
  surface: 'project',
  opener: OPENER,
  replacing: help,
  still: () => store.getState().modal === help,
  ...over
});

beforeEach(() => {
  help = { kind: 'help', ref: 'importing.wordpress#existing-project' };
  helpDialog = { help: true };
  openDialogs.splice(0, openDialogs.length, helpDialog);
  setOpenWriter(async () => true)();
  store.setState({
    snapshot: project(),
    modal: help,
    leaving: false,
    viewAs: null,
    post: null,
    postRead: null,
    wordpressImport: null,
    platformStart: null,
    toasts: [],
    remote: { phase: 'idle' }
  });
});

describe('which destination a section offers (#5812)', () => {
  it('offers only the destinations Studio knows, each where it belongs', () => {
    expect(offeredDestination(['import.wordpress'], 'project')).toBe('import.wordpress');
    expect(offeredDestination(['history.versions'], 'project')).toBe('history.versions');
    expect(offeredDestination(['welcome.wordpress'], 'welcome')).toBe('welcome.wordpress');
    // Welcome's guide is Welcome's, and a project's places are the project's: neither is offered in the other.
    expect(offeredDestination(['welcome.wordpress'], 'project')).toBeNull();
    expect(offeredDestination(['import.wordpress', 'history.versions'], 'welcome')).toBeNull();
    // In another computer's live session a project's places are offered, to say whose they are.
    expect(offeredDestination(['history.versions'], 'viewer')).toBe('history.versions');
    expect(offeredDestination(['welcome.wordpress'], 'viewer')).toBeNull();
  });

  it('never offers a name it doesn’t know, whatever the data holds', () => {
    for (const names of [
      ['constructor'],
      ['__proto__'],
      ['toString'],
      ['import:wordpress'],
      ['Import.WordPress'],
      [' import.wordpress'],
      ['siteorigin://open'],
      [42, null, { name: 'import.wordpress' }],
      'import.wordpress',
      { 0: 'import.wordpress', length: 1 },
      null,
      undefined
    ])
      expect(offeredDestination(names, 'project')).toBeNull();
    // The first one it knows that belongs here, past any it doesn't.
    expect(offeredDestination(['fabricated.place', 'welcome.wordpress', 'history.versions'], 'project')).toBe('history.versions');
  });

  it('says what lasts while the project stays as it is open', () => {
    const s = (over: Record<string, unknown> = {}) => ({
      snapshot: project(),
      remote: { phase: 'idle' },
      leaving: false,
      viewAs: null,
      ...over
    });
    expect(destinationBlocked('import.wordpress', 'project', s())).toBeNull();
    expect(destinationBlocked('import.wordpress', 'viewer', s())).toBe('host');
    expect(destinationBlocked('history.versions', 'project', s({ remote: { phase: 'admitted' } }))).toBe('host');
    // Joining, the guest's editor is not the host's yet either.
    expect(destinationBlocked('import.wordpress', 'project', s({ remote: { phase: 'joining' } }))).toBe('host');
    const readOnly = { ...project(), readOnly: { reason: 'Another app has it open.' } };
    expect(destinationBlocked('import.wordpress', 'project', s({ snapshot: readOnly }))).toBe('readOnly');
    // Its saved versions can still be looked at.
    expect(destinationBlocked('history.versions', 'project', s({ snapshot: readOnly }))).toBeNull();
    expect(destinationBlocked('import.wordpress', 'project', s({ viewAs: { opening: 'w#1', role: 'client' } }))).toBe('viewAs');
    // A View as preview of another opening is over.
    expect(destinationBlocked('import.wordpress', 'project', s({ viewAs: { opening: 'w#0', role: 'client' } }))).toBeNull();
    expect(destinationBlocked('import.wordpress', 'project', s({ snapshot: null }))).toBe('gone');
    expect(destinationBlocked('import.wordpress', 'project', s({ leaving: true }))).toBe('gone');
    expect(destinationBlocked('welcome.wordpress', 'welcome', s({ snapshot: null }))).toBeNull();
  });
});

describe('following a destination (#5812)', () => {
  it('opens Saved versions in Help’s place, focus to go back to what opened Help, once the entry being written is saved', async () => {
    const save = held<boolean>();
    // The writer's whole entry, fields included, not only its text.
    const flush = vi.fn(async () => true);
    const all = vi.fn(() => save.promise);
    setOpenWriter(flush, all);
    const followed = followDestination('history.versions', ctx());
    await settle();
    expect(store.getState().modal).toBe(help);
    save.settle(true);
    expect(await followed).toBeNull();
    expect(store.getState().modal).toEqual({ kind: 'history', tab: 'versions', opening: 'w#1', opener: OPENER, focus: 'tab' });
    expect([flush.mock.calls.length, all.mock.calls.length]).toEqual([0, 1]);
  });

  it('opens Saved versions to look at in a project open read-only', async () => {
    store.setState({ snapshot: { ...project(), readOnly: { reason: 'Another app has it open.' } } });
    expect(await followDestination('history.versions', ctx())).toBeNull();
    expect(store.getState().modal).toMatchObject({ kind: 'history', tab: 'versions' });
  });

  it('opens the whole site’s Import at WordPress in Help’s place, once the entry being written is saved', async () => {
    const save = held<boolean>();
    const flush = vi.fn(async () => true);
    const all = vi.fn(() => save.promise);
    setOpenWriter(flush, all);
    const followed = followDestination('import.wordpress', ctx());
    await settle();
    // Help stays while the entry saves.
    expect(store.getState().modal).toBe(help);
    save.settle(true);
    expect(await followed).toBeNull();
    expect(store.getState().modal).toMatchObject({
      kind: 'import',
      opening: 'w#1',
      target: { collectionId: null, pages: true },
      opener: OPENER,
      platform: 'wordpress'
    });
    // Nothing chosen or read: the person chooses the file there.
    expect(store.getState().modal).not.toHaveProperty('first');
    expect(store.getState().modal).not.toHaveProperty('way');
    expect([flush.mock.calls.length, all.mock.calls.length]).toEqual([0, 1]);
  });

  it('leaves Help as it was when the entry being written can’t be saved, or its save fails', async () => {
    for (const name of ['import.wordpress', 'history.versions'])
      for (const save of [async () => false, async () => Promise.reject(new Error('disk full'))]) {
        setOpenWriter(save);
        expect(await followDestination(name, ctx()), name).toBe('unsaved');
        expect(store.getState().modal, name).toBe(help);
      }
    expect(store.getState().toasts).toEqual([]);
  });

  it('gives up when the project changes, Help closes or moves on, or another dialog opens while the entry saves', async () => {
    // Help reading another of its pages: the same dialog, moved on.
    let page = 1;
    const cases: Array<[string, () => void, Block]> = [
      ['another project', () => store.setState({ snapshot: project('w#2') }), 'gone'],
      ['another page of Help', () => void (page = 2), 'gone'],
      ['Help closed', () => store.setState({ modal: null }), 'gone'],
      ['Help opened again', () => store.setState({ modal: { kind: 'help', ref: 'importing.wordpress#existing-project' } }), 'gone'],
      ['a question', () => void store.confirmDialog({ title: 'Open this website?', message: 'x', key: 'test-question' }), 'dialog'],
      ['another dialog', () => openDialogs.push({ other: true }), 'dialog'],
      ['an import read', () => store.setState({ postRead: { opening: 'w#1', requestId: 'r', kind: 'wordpress', progress: 0 } }), 'busy'],
      ['read-only now', () => store.setState({ snapshot: { ...project(), readOnly: { reason: 'Locked.' } } }), 'readOnly'],
      ['a live session', () => store.setState({ remote: { phase: 'joining' } }), 'host']
    ];
    for (const name of ['import.wordpress', 'history.versions'])
      for (const [what, change, expected] of cases) {
        // Read-only, Saved versions can still be looked at.
        if (name === 'history.versions' && expected === 'readOnly') continue;
        const before = store.getState().modal;
        const save = held<boolean>();
        setOpenWriter(() => save.promise);
        page = 1;
        const followed = followDestination(name, ctx({ still: () => store.getState().modal === help && page === 1 }));
        await settle();
        change();
        const now = store.getState().modal;
        save.settle(true);
        expect(await followed, `${name}: ${what}`).toBe(expected);
        // Whatever was open then is open now: the destination never took its place.
        expect(store.getState().modal, `${name}: ${what}`).toBe(now);
        store.withdrawConfirm('test-question');
        await settle();
        openDialogs.splice(1);
        store.setState({ snapshot: project(), modal: before, postRead: null, remote: { phase: 'idle' } });
      }
  });

  it('waits for an import already under way, starting or being read', async () => {
    for (const under of [
      { postRead: { opening: 'w#1', requestId: 'r', kind: 'wordpress', progress: 0 } },
      { wordpressImport: { path: '/site.xml', opening: 'w#1', reading: true } },
      { wordpressImport: { path: '/site.xml', opening: 'w#1' } },
      { platformStart: { opening: 'w#1', platform: 'wordpress' } }
    ]) {
      store.setState(under);
      for (const name of ['import.wordpress', 'history.versions']) expect(await followDestination(name, ctx()), name).toBe('busy');
      expect(store.getState().modal).toBe(help);
      store.setState({ postRead: null, wordpressImport: null, platformStart: null });
    }
    // One left from another opening of a project is not this one's.
    store.setState({ postRead: { opening: 'w#0', requestId: 'r', kind: 'wordpress', progress: 0 } });
    expect(await followDestination('history.versions', ctx())).toBeNull();
    store.setState({ postRead: null });
  });

  it('follows one press once while the entry is still saving', async () => {
    const save = held<boolean>();
    const flush = vi.fn(() => save.promise);
    setOpenWriter(flush);
    const first = followDestination('import.wordpress', ctx());
    await settle();
    expect(await followDestination('import.wordpress', ctx())).toBe('busy');
    save.settle(true);
    expect(await first).toBeNull();
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('never opens over a dialog other than Help, or a question', async () => {
    openDialogs.push({ other: true });
    expect(await followDestination('history.versions', ctx())).toBe('dialog');
    expect(await followDestination('import.wordpress', ctx())).toBe('dialog');
    openDialogs.splice(1);
    const settings = { kind: 'settings' };
    store.setState({ modal: settings });
    expect(await followDestination('history.versions', ctx())).toBe('gone');
    expect(await followDestination('history.versions', ctx({ still: () => true }))).toBe('dialog');
    expect(store.getState().modal).toBe(settings);
    store.setState({ modal: help });
    void store.confirmDialog({ title: 'Open this website?', message: 'x', key: 'test-question' });
    expect(await followDestination('history.versions', ctx())).toBe('dialog');
    expect(store.getState().modal).toBe(help);
    store.withdrawConfirm('test-question');
    await settle();
  });

  it('goes nowhere for a live guest, a read-only project or View as, and changes no setting or access', async () => {
    const changes: Array<[Record<string, unknown>, Block, string[]]> = [
      [{ remote: { phase: 'admitted' } }, 'host', ['import.wordpress', 'history.versions']],
      [{ snapshot: { ...project(), readOnly: { reason: 'Locked.' } } }, 'readOnly', ['import.wordpress']],
      [{ viewAs: { opening: 'w#1', role: 'client' } }, 'viewAs', ['import.wordpress', 'history.versions']]
    ];
    for (const [change, expected, names] of changes) {
      store.setState(change);
      const before = { ...store.getState() };
      for (const name of names) expect(await followDestination(name, ctx()), name).toBe(expected);
      expect(store.getState()).toEqual(before);
      store.setState({ snapshot: project(), remote: { phase: 'idle' }, viewAs: null });
    }
    expect(await followDestination('history.versions', ctx({ surface: 'viewer' }))).toBe('host');
    expect(store.getState().modal).toBe(help);
  });

  it('opens Welcome’s guide at WordPress only on Welcome', async () => {
    store.setState({ snapshot: null });
    const openWelcomeGuide = vi.fn(() => true);
    expect(await followDestination('welcome.wordpress', ctx({ surface: 'welcome', openWelcomeGuide }))).toBeNull();
    expect(openWelcomeGuide).toHaveBeenCalledWith('wordpress', OPENER);
    // A project's places aren't Welcome's, and Welcome's guide isn't a project's.
    expect(await followDestination('import.wordpress', ctx({ surface: 'welcome', openWelcomeGuide }))).toBe('gone');
    store.setState({ snapshot: project() });
    expect(await followDestination('welcome.wordpress', ctx({ openWelcomeGuide }))).toBe('gone');
    expect(openWelcomeGuide).toHaveBeenCalledTimes(1);
    // Welcome declining (a project on its way, about to take its place) leaves Help open, with nothing to say.
    store.setState({ snapshot: null });
    expect(await followDestination('welcome.wordpress', ctx({ surface: 'welcome', openWelcomeGuide: () => false }))).toBe('gone');
    expect(store.getState().modal).toBe(help);
  });

  it('follows nothing for a name it doesn’t know or typed text', async () => {
    const before = { ...store.getState() };
    for (const name of ['import:wordpress', 'constructor', '__proto__', 'Open WordPress import', 'siteorigin://open', '', 42, null, {}])
      expect(await followDestination(name, ctx())).toBe('gone');
    expect(store.getState()).toEqual(before);
  });
});
