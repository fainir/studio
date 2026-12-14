/**
 * A service Import chose before a collection could take it (#6235): Import sends the author to Content to make one, and
 * that collection's Connect external source… opens at the service, once, never at the first kind of source.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ProjectState } from '@shared/types';
import type { ProjectSnapshot } from '@shared/api';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';

vi.stubGlobal('window', {
  builder: { project: { saveLocalState: async () => undefined, apply: () => new Promise(() => undefined) } },
  platform: 'darwin',
  addEventListener: () => undefined,
  removeEventListener: () => undefined
});
vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0));

type Pending = { opening: string; name: string; adapter: string; articles: boolean };
interface EditorState {
  snapshot: ProjectSnapshot | null;
  modal: unknown;
  pendingConnect: Pending | null;
}
const load = (path: string) => import(/* @vite-ignore */ path);
const store = (await load('../../src/renderer/src/store')) as {
  getState: () => EditorState;
  setState: (p: Partial<EditorState> & Record<string, unknown>) => void;
};
const { canConnect, connectLabel, connectionOpened, openConnect, pendingConnectFor, rememberConnect } = (await load(
  '../../src/renderer/src/lib/connect-pending'
)) as {
  canConnect: (state: ProjectState, id: string, articles: boolean) => boolean;
  connectLabel: (pending: Pending | null) => string;
  connectionOpened: (collectionId: string) => void;
  openConnect: (collectionId: string, opening: string) => void;
  pendingConnectFor: (pending: Pending | null, state: ProjectState | null, opening: string | null, collectionId: string) => Pending | null;
  rememberConnect: (pending: Pending | null) => void;
};

const OPENING = 'site#1';
const GHOST: Pending = { opening: OPENING, name: 'Ghost', adapter: 'ghost', articles: true };

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;

/** A site with an empty collection of articles (Dispatches) and an empty collection of records (Team). */
function site(): ProjectState {
  return run(
    createStarterState('business', 'Test Studio', false),
    { type: 'collection.create', collectionId: 'dispatches', name: 'Dispatches', kind: 'editorial', route: '/dispatches/' },
    { type: 'collection.create', collectionId: 'team', name: 'Team', kind: 'structured', route: '/team/' }
  );
}

const open = (state: ProjectState, opening = OPENING) =>
  store.setState({ snapshot: { state, revision: 1, workspaceKey: opening } as unknown as ProjectSnapshot });

beforeEach(() => store.setState({ snapshot: null, modal: null, pendingConnect: null }));

describe('the service Import remembers for a collection made in Content', () => {
  it('opens the new collection’s connection at the service, then forgets it', () => {
    const state = site();
    open(state);
    rememberConnect(GHOST);
    expect(connectLabel(pendingConnectFor(store.getState().pendingConnect, state, OPENING, 'dispatches'))).toBe('Connect to Ghost…');

    openConnect('dispatches', OPENING);
    expect(store.getState().modal).toEqual({
      kind: 'source-settings',
      collectionId: 'dispatches',
      opening: OPENING,
      draft: { sourceId: 'dispatches', name: 'Ghost', adapter: 'ghost', collectionId: 'dispatches', config: {} }
    });
    expect(store.getState().pendingConnect).toBeNull();

    // The next connection starts as usual.
    store.setState({ modal: null });
    openConnect('dispatches', OPENING);
    expect(store.getState().modal).toEqual({ kind: 'source-settings', collectionId: 'dispatches', opening: OPENING });
    expect(connectLabel(null)).toBe('Connect external source…');
  });

  it('starts a collection of records as usual, since a source of articles can’t fill it, and uses the choice up', () => {
    const state = site();
    open(state);
    rememberConnect(GHOST);
    expect(canConnect(state, 'team', true)).toBe(false);
    // A service whose entries aren't articles (Notion) takes a collection of records.
    const notion = { opening: OPENING, name: 'Notion', adapter: 'notion', articles: false };
    expect(pendingConnectFor(notion, state, OPENING, 'team')).toBe(notion);
    expect(pendingConnectFor(GHOST, state, OPENING, 'team')).toBeNull();
    openConnect('team', OPENING);
    expect(store.getState().modal).toEqual({ kind: 'source-settings', collectionId: 'team', opening: OPENING });
    expect(store.getState().pendingConnect).toBeNull();
  });

  it('names a source the collection’s own ID can’t take after its owner', () => {
    const state = run(site(), {
      type: 'source.upsert',
      sourceId: 'dispatches',
      name: 'Sheet',
      adapter: 'rest',
      collectionId: 'team',
      config: { url: 'https://example.com/team.json' }
    } as EditOperation);
    open(state);
    rememberConnect(GHOST);
    openConnect('dispatches', OPENING);
    expect(store.getState().modal).toMatchObject({ draft: { sourceId: 'dispatches-2', adapter: 'ghost', collectionId: 'dispatches' } });
  });

  it('is used up by a new connection opened elsewhere (Chat), never by an existing one’s settings', () => {
    const state = run(site(), {
      type: 'source.upsert',
      sourceId: 'team',
      name: 'Sheet',
      adapter: 'rest',
      collectionId: 'team',
      config: { url: 'https://example.com/team.json' }
    } as EditOperation);
    open(state);
    rememberConnect(GHOST);
    connectionOpened('team');
    expect(store.getState().pendingConnect).toEqual(GHOST);
    connectionOpened('dispatches');
    expect(store.getState().pendingConnect).toBeNull();
  });

  it('keeps the choice when only an existing connection’s settings are opened', () => {
    const state = run(site(), {
      type: 'source.upsert',
      sourceId: 'team',
      name: 'Sheet',
      adapter: 'rest',
      collectionId: 'team',
      config: { url: 'https://example.com/team.json' }
    } as EditOperation);
    open(state);
    rememberConnect(GHOST);
    openConnect('team', OPENING);
    expect(store.getState().modal).toEqual({ kind: 'source-settings', collectionId: 'team', opening: OPENING });
    expect(store.getState().pendingConnect).toEqual(GHOST);
  });

  it('never reaches another opening of the project, a collection with entries, or an unknown kind of source', () => {
    const state = site();
    expect(pendingConnectFor(GHOST, state, 'site#2', 'dispatches')).toBeNull();
    open(state, 'site#2');
    rememberConnect(GHOST);
    openConnect('dispatches', 'site#2');
    expect(store.getState().modal).toEqual({ kind: 'source-settings', collectionId: 'dispatches', opening: 'site#2' });

    const filled = run(state, {
      type: 'entry.create',
      collectionId: 'dispatches',
      title: 'First'
    } as EditOperation);
    expect(pendingConnectFor(GHOST, filled, OPENING, 'dispatches')).toBeNull();

    rememberConnect(GHOST);
    rememberConnect({ ...GHOST, adapter: 'no-such-source' });
    expect(store.getState().pendingConnect).toBeNull();

    // A request from an opening since closed leaves the open project's choice alone.
    open(state);
    rememberConnect(GHOST);
    openConnect('dispatches', 'site#0');
    expect(store.getState().pendingConnect).toEqual(GHOST);
  });
});
