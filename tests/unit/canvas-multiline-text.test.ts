/**
 * Text typed on the canvas into a field that declares `multiline` keeps its line breaks (#6329): the page reads them
 * as they show (shared/typed-text), the editor tells the page which fields keep them (the code text target and
 * canvasTextMultiline), and the commit stores them, with an edit that changes nothing making no change. One-line
 * fields are saved as one line, as before. The editor's actions run against a real project session behind a stand-in
 * for the preload bridge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementRef, InstanceNode, OwnerRef, ProjectState, RichText } from '@shared/types';
import type { ProjectSnapshot } from '@shared/api';
import { createStarterState } from '@catalogue/starters';
import { P } from '@catalogue/dsl';
import { ProjectSession } from '../../src/main/project/session';
import { codeTextShown, codeTextTarget, type CodeTextTarget } from '@shared/model';
import { typedText } from '@shared/typed-text';
import { projectDesign } from './fixtures/packs';

let session: ProjectSession;
const bridge = {
  project: {
    apply: (batch: Parameters<ProjectSession['apply']>[0], opts: { label?: string; coalesceKey?: string } = {}) =>
      session.apply(batch, { label: opts.label ?? 'Edit', coalesceKey: opts.coalesceKey, source: 'user' }).then(refresh),
    undo: () => session.undo().then(refresh),
    redo: () => session.redo().then(refresh),
    saveLocalState: async () => {}
  },
  ai: { stop: async () => {} },
  platform: 'darwin'
};
vi.stubGlobal('window', { builder: bridge });

const load = (path: string) => import(/* @vite-ignore */ path);
const actions = (await load('../../src/renderer/src/lib/actions')) as {
  commitText: (ref: ElementRef, text: string | RichText) => Promise<'restore' | void>;
  commitCodeText: (t: CodeTextTarget, text: string | RichText) => Promise<'restore' | void>;
  canvasTextMultiline: (snapshot: ProjectSnapshot, edit: { ref: ElementRef; code?: CodeTextTarget }) => boolean;
  showsCodeText: (snapshot: ProjectSnapshot, t: CodeTextTarget, shown: string) => boolean;
  showsInlineText: (snapshot: ProjectSnapshot, ref: ElementRef, shown: string) => boolean;
};
const store = (await load('../../src/renderer/src/store')) as {
  setState: (p: Record<string, unknown>) => void;
  getState: () => { snapshot: ProjectSnapshot };
};

function refresh<T>(r: T): T {
  store.setState({
    snapshot: {
      state: session.state,
      revision: session.revision,
      history: session.historyInfo(),
      workspaceKey: 'opening#multiline',
      aiBusy: false,
      dir: 'project'
    } as unknown as ProjectSnapshot
  });
  return r;
}

/** A design of the project's own with a multiline note, a one-line eyebrow and rich text, each a placement fills in. */
function withBand(state: ProjectState): ProjectState {
  projectDesign(state, {
    componentId: 'test.band',
    name: 'Band',
    properties: { eyebrow: P.str('Eyebrow', 'Welcome'), hours: P.text('Hours', 'Open daily'), body: P.rich('Body', ['Hello']) },
    parts: { root: { nodeId: 'root', label: 'Section', styleControls: [] } },
    build: (b) =>
      b.el('root', 'section', { name: 'Section' }, [
        b.text('eyebrow', 'p', { $prop: 'eyebrow' }, { name: 'Eyebrow' }),
        b.text('hours', 'p', { $prop: 'hours' }, { name: 'Hours' }),
        b.rich('body', { $prop: 'body' }, { name: 'Body' })
      ])
  });
  return state;
}

const dirs: string[] = [];
beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'so-multiline-'));
  dirs.push(dir);
  session = await ProjectSession.create(dir, withBand(createStarterState('business', 'Studio', false)));
  store.setState({
    toasts: [],
    selection: null,
    layerSet: null,
    pageId: session.state.site.homePageId,
    definitionMode: null,
    mode: 'edit'
  });
  refresh(null);
});
afterEach(async () => {
  await session.close();
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const homeId = () => session.state.site.homePageId;
const home = (): OwnerRef => ({ kind: 'page', id: homeId() });
const snap = () => store.getState().snapshot;
async function place(id: string, definitionId: string) {
  const placed = await bridge.project.apply(
    { operations: [{ type: 'node.insert', newNodeId: id, owner: home(), parentId: null, index: 0, definitionId }] },
    { label: 'Add' }
  );
  expect(placed.ok).toBe(true);
}
const code = (node: string, bind: string) => codeTextTarget(session.state, { ctx: `page:${homeId()}`, node, bind });
const HOURS = 'Mon to Fri, 9 to 5\nSat, 10 to 2\n\nClosed on Sundays';

describe('the text the page hands back for a field (#6329)', () => {
  it('keeps the lines and blank lines of a multiline field, evening out only the spacing inside each line', () => {
    expect(typedText('  Mon  to Fri  \r\nSat \n\n Closed \n', true)).toBe('Mon to Fri\nSat\n\nClosed');
    // The empty line an editor keeps open for the caret, at either end, is no part of it.
    expect(typedText('\nOne\n\n', true)).toBe('One');
    expect(typedText(HOURS, true)).toBe(HOURS);
  });

  it('saves a one-line field as one line, as before', () => {
    expect(typedText('  Mon to Fri\nSat\n\nClosed  ')).toBe('Mon to Fri Sat Closed');
  });
});

describe('multiline theme copy typed on the canvas (#6329)', () => {
  it('marks a code placement’s multiline property and list item field, and not its one-line text', async () => {
    await place('n_hero', 'foundation.hero.split');
    await place('n_grid', 'foundation.features.grid');
    expect(code('n_hero', 'lead')?.multiline).toBe(true);
    expect(code('n_hero', 'heading')?.multiline).toBeUndefined();
    const grid = session.state.pages[homeId()].nodes.n_grid as InstanceNode;
    const items = (grid.props.items ?? session.state.components[grid.definitionId].properties.items.default) as Array<{ id: string }>;
    const item = code('n_grid', `items.description#${items[0].id}`);
    expect(item?.multiline).toBe(true);
    expect(code('n_grid', `items.title#${items[0].id}`)?.multiline).toBeUndefined();
    const ref = { owner: home(), instancePath: [], nodeId: 'n_hero' };
    expect(actions.canvasTextMultiline(snap(), { ref, code: code('n_hero', 'lead')! })).toBe(true);
    expect(actions.canvasTextMultiline(snap(), { ref, code: code('n_hero', 'heading')! })).toBe(false);
  });

  it('stores the lines typed over a multiline property and list item field, which undo and redo take back and bring back', async () => {
    await place('n_hero', 'foundation.hero.split');
    await place('n_grid', 'foundation.features.grid');
    const lead = code('n_hero', 'lead')!;
    const grid = session.state.pages[homeId()].nodes.n_grid as InstanceNode;
    const items = (grid.props.items ?? session.state.components[grid.definitionId].properties.items.default) as Array<{ id: string }>;
    const item = code('n_grid', `items.description#${items[0].id}`)!;
    const before = codeTextShown(session.state, lead);
    expect(await actions.commitCodeText(lead, HOURS)).toBeUndefined();
    expect(codeTextShown(session.state, lead)).toBe(HOURS);
    expect(await actions.commitCodeText(item, 'First line\n\nSecond line')).toBeUndefined();
    expect(codeTextShown(session.state, item)).toBe('First line\n\nSecond line');
    await bridge.project.undo();
    await bridge.project.undo();
    expect(codeTextShown(session.state, lead)).toBe(before);
    await bridge.project.redo();
    expect(codeTextShown(session.state, lead)).toBe(HOURS);
  });

  it('makes no change when the lines come back as they were, a Windows line ending included', async () => {
    await place('n_hero', 'foundation.hero.split');
    const lead = code('n_hero', 'lead')!;
    expect(await actions.commitCodeText(lead, 'One\r\nTwo\r\n\r\nThree')).toBeUndefined();
    const revision = session.revision;
    expect(await actions.commitCodeText(lead, typedText('One\r\nTwo\r\n\r\nThree', true))).toBe('restore');
    expect(session.revision, 'nothing was stored').toBe(revision);
    expect(codeTextShown(session.state, lead)).toBe('One\r\nTwo\r\n\r\nThree');
  });

  it('reads whether a kept draft’s text keeps its lines from the field as declared now, not as the draft knew it', async () => {
    await place('n_hero', 'foundation.hero.split');
    const ref = { owner: home(), instancePath: [], nodeId: 'n_hero' };
    // A target kept while its field was one line long: the field keeps its lines now.
    const { multiline: _, ...kept } = code('n_hero', 'lead')!;
    expect(actions.canvasTextMultiline(snap(), { ref, code: kept })).toBe(true);
    expect(await actions.commitCodeText(kept, 'One\r\nTwo')).toBeUndefined();
    const revision = session.revision;
    expect(await actions.commitCodeText(kept, 'One\nTwo')).toBe('restore');
    expect(session.revision).toBe(revision);
  });

  it('tells a page that showed other lines from one that showed the field’s own, though their words are the same', async () => {
    await place('n_hero', 'foundation.hero.split');
    await place('n_band', 'foundation.test.band');
    const lead = code('n_hero', 'lead')!;
    expect(await actions.commitCodeText(lead, HOURS)).toBeUndefined();
    expect(actions.showsCodeText(snap(), lead, HOURS)).toBe(true);
    expect(actions.showsCodeText(snap(), lead, HOURS.replace('\n\n', '\n'))).toBe(false);
    const hours: ElementRef = { owner: home(), instancePath: ['n_band'], nodeId: 'hours' };
    expect(await actions.commitText(hours, HOURS)).toBeUndefined();
    expect(actions.showsInlineText(snap(), hours, HOURS)).toBe(true);
    expect(actions.showsInlineText(snap(), hours, HOURS.replace(/\n/g, ' '))).toBe(false);
  });

  it('knows which of a placement’s bound texts keep their lines, and stores the lines of the one that does', async () => {
    await place('n_band', 'foundation.test.band');
    const at = (nodeId: string): ElementRef => ({ owner: home(), instancePath: ['n_band'], nodeId });
    expect(actions.canvasTextMultiline(snap(), { ref: at('hours') })).toBe(true);
    expect(actions.canvasTextMultiline(snap(), { ref: at('eyebrow') })).toBe(false);
    expect(actions.canvasTextMultiline(snap(), { ref: at('body') })).toBe(false);
    expect(await actions.commitText(at('hours'), HOURS)).toBeUndefined();
    const band = session.state.pages[homeId()].nodes.n_band as InstanceNode;
    expect(band.props.hours).toBe(HOURS);
    const revision = session.revision;
    expect(await actions.commitText(at('hours'), HOURS)).toBe('restore');
    expect(session.revision).toBe(revision);
  });
});
