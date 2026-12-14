import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstanceNode, ListItem, OwnerRef } from '@shared/types';
import type { ProjectSnapshot } from '@shared/api';
import { createStarterState } from '@catalogue/starters';
import { P, type ComponentSpec } from '@catalogue/dsl';
import { makeInstance } from '@engine/install';
import { applyOperations } from '@pipeline/apply';
import { FOUNDATION_AUTHOR } from './fixtures/packs';
import { ProjectSession } from '../../src/main/project/session';

/*
 * A list row renamed and then moved without leaving its field first (#6018): the field saves as it loses focus, and
 * the move made by the same click is named for the row as that save leaves it.
 */

let session: ProjectSession;
let opening = 'opening#list-label';
let openings = 0;
const snapshot = () =>
  ({
    state: session.state,
    revision: session.revision,
    history: session.historyInfo(),
    workspaceKey: opening,
    aiBusy: false,
    dir: 'project'
  }) as unknown as ProjectSnapshot;
function refresh<T>(r: T): T {
  store.setState({ snapshot: snapshot() });
  return r;
}
/** The app sends a save's answer and the changed project separately: off, the window hears of neither change. */
let shows = true;
vi.stubGlobal('window', {
  builder: {
    project: {
      apply: (batch: Parameters<ProjectSession['apply']>[0], opts: { label?: string; coalesceKey?: string } = {}) =>
        session
          .apply(batch, { label: opts.label ?? 'Edit', coalesceKey: opts.coalesceKey, source: 'user' })
          .then((r) => (shows ? refresh(r) : r)),
      snapshot: async () => snapshot(),
      saveLocalState: async () => {}
    },
    ai: { stop: async () => {} },
    platform: 'darwin'
  }
});

const load = (path: string) => import(/* @vite-ignore */ path);
const store = (await load('../../src/renderer/src/store')) as {
  provideEditing: (apply: typeof applyOperations) => void;
  getState: () => { toasts: Array<{ text: string }> };
  setState: (p: Record<string, unknown>) => void;
  commitDraft: <T>(base: ProjectSnapshot | null, commit: () => T, text?: string | null) => T;
};
const edits = (await load('../../src/renderer/src/panels/inspector/edits')) as {
  applyListOp: (owner: OwnerRef, nodeId: string, prop: string, op: object, label: string, coalesceKey?: string) => Promise<unknown>;
};

// The editor hands the store the engine as it loads (editor-entry.ts).
store.provideEditing(applyOperations);
const toasts = () => store.getState().toasts.map((t) => t.text);

let placed: InstanceNode;
const dirs: string[] = [];

beforeEach(async () => {
  opening = `opening#list-label-${++openings}`;
  const spec: ComponentSpec = {
    componentId: 'test.points',
    name: 'Points',
    category: 'content',
    tags: [],
    icon: 'sparkles',
    description: '',
    properties: {
      items: P.list('Points', 'Point', { title: P.str('Title', 'Point') }, [
        { title: 'One' },
        { title: 'Glazing a bowl' },
        { title: 'Three' }
      ])
    },
    parts: {},
    build: (b) => b.el('root', 'section', {}, [])
  };
  const def = { ...FOUNDATION_AUTHOR.managed(spec), owner: 'project' as const };
  const state = createStarterState('blank', 'List labels', false);
  state.components[def.id] = def;
  placed = makeInstance(def, {});
  placed.props.items = [
    { id: 'row-1', title: 'One' },
    { id: 'row-2', title: 'Glazing a bowl' },
    { id: 'row-3', title: 'Three' }
  ];
  const page = state.pages[state.site.homePageId];
  page.nodes[placed.id] = placed;
  page.rootIds.push(placed.id);
  const dir = mkdtempSync(join(tmpdir(), 'so-list-label-'));
  dirs.push(dir);
  session = await ProjectSession.create(dir, state);
  shows = true;
  store.setState({ toasts: [] });
  refresh(null);
});
afterEach(async () => {
  await session.close();
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const home = (): OwnerRef => ({ kind: 'page', id: session.state.site.homePageId });
const rows = () => (session.state.pages[session.state.site.homePageId].nodes[placed.id] as InstanceNode).props.items as ListItem[];
const titles = () => rows().map((r) => r.title);
const labels = () => session.historyInfo().entries.map((e) => (e as { label: string }).label);

/** A row's title typed and saved as the field is left, the way the Inspector's field commits it. */
const retitle = (itemId: string, value: string) =>
  store.commitDraft(
    snapshot(),
    () => edits.applyListOp(home(), placed.id, 'items', { kind: 'field', itemId, field: 'title', value }, 'Edit', `k:${itemId}`),
    value
  );
const list = (op: object) => edits.applyListOp(home(), placed.id, 'items', op, 'Edit list');

describe('a list row named by History after the field it was typed in (#6018)', () => {
  it('names a move made by the click that left the field with the new title', async () => {
    const saved = retitle('row-2', 'Firing a test tile');
    const moved = list({ kind: 'move', itemId: 'row-2', index: 2 });
    // Sent at once, behind the save: an Undo pressed now takes back the move, the new wording kept.
    const undone = session.undo();
    await Promise.all([saved, moved, undone]);
    expect(labels()).toContainEqual(expect.stringContaining('Move “Firing a test tile” from 2 to 3'));
    expect(titles()).toEqual(['One', 'Firing a test tile', 'Three']);
  });

  it('reads a save still queued behind another field’s', async () => {
    const first = retitle('row-1', 'Wedging');
    const second = retitle('row-2', 'Firing a test tile');
    const moved = list({ kind: 'move', itemId: 'row-2', index: 2 });
    await Promise.all([first, second, moved]);
    expect(rows().map((r) => r.id)).toEqual(['row-1', 'row-3', 'row-2']);
    expect(labels()).toContainEqual(expect.stringContaining('Move “Firing a test tile” from 2 to 3'));
  });

  it('reads a save that was answered before the window shows it', async () => {
    shows = false;
    await retitle('row-2', 'Firing a test tile');
    await list({ kind: 'move', itemId: 'row-2', index: 2 });
    expect(labels()).toContainEqual(expect.stringContaining('Move “Firing a test tile” from 2 to 3'));
  });

  it('drops a save once the window shows it, so a title since undone is not read back', async () => {
    await retitle('row-2', 'Firing a test tile');
    await session.undo();
    refresh(null);
    await list({ kind: 'move', itemId: 'row-2', index: 2 });
    expect(labels()).toContainEqual(expect.stringContaining('Move “Glazing a bowl” from 2 to 3'));
  });

  it('keeps the project’s title after a save that was refused', async () => {
    vi.spyOn(session, 'apply').mockResolvedValueOnce({
      ok: false,
      revision: session.revision,
      error: { code: 'INVALID', message: 'No.', recoverable: true }
    } as never);
    await retitle('row-2', 'Firing a test tile');
    await list({ kind: 'move', itemId: 'row-2', index: 2 });
    expect(labels()).toContainEqual(expect.stringContaining('Move “Glazing a bowl” from 2 to 3'));
  });

  it('names a row removed by that click in History and in the notice', async () => {
    const saved = retitle('row-2', 'Firing a test tile');
    const removed = list({ kind: 'remove', itemId: 'row-2', title: 'Glazing a bowl' });
    await Promise.all([saved, removed]);
    expect(titles()).toEqual(['One', 'Three']);
    expect(labels()).toContainEqual(expect.stringContaining('Remove “Firing a test tile”'));
    expect(toasts()).toContain('Removed Firing a test tile.');
  });

  it('keeps the panel’s words for a removed row whose title did not change', async () => {
    await list({ kind: 'remove', itemId: 'row-2', title: 'Glazing a bowl (/classes/)' });
    expect(toasts()).toContain('Removed Glazing a bowl (/classes/).');
  });
});
