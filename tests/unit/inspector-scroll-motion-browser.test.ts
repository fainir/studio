/**
 * The Inspector's scroll motion (#5054), inside a container's Motion field (#5936): a page's ordinary container moves
 * with the scroll once On scroll is chosen, and its effect, distance and range are tuned there, each change one
 * `node.setScrollMotion` edit. Motion is one choice (None, Enter once or On scroll), so a container enters once or moves
 * with the scroll, never both: switching is one edit that clears the other kind. A container in a list is offered rise,
 * fade and scale (#5379), with no jumps. The real Inspector and store run in a real browser, over a project the engine made.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ElementNode, OwnerRef, ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { listThemes } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { fieldKey } from '@shared/held';
import { withoutThemeMotion } from './fixtures/packs';

// What these tests check stands apart from the motion style Foundation gives a site without its own (#3510).
withoutThemeMotion();

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://inspector-scroll-motion.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { Inspector } from ${renderer('panels/Inspector')};`,
  `import { useStore } from ${renderer('store')};`,
  `import { registerPacks } from ${JSON.stringify(resolve('src/catalogue/index'))};`,
  // As the editor does before it first renders.
  'window.packs = (list) => registerPacks(list);',
  "const root = createRoot(document.getElementById('root'));",
  'window.show = (state, patch) => {',
  "  flushSync(() => useStore.setState({ snapshot: { workspaceKey: 'w', state }, pageId: state.site.homePageId, selection: null, leftTab: 'posts', postView: 'write', mode: 'edit', post: null, postPreviewAt: null, seoSubject: null, ...patch }));",
  "  flushSync(() => root.render(h('div', { id: 'dock-panel-inspect' }, h(Inspector))));",
  '};',
  // What the canvas would hear from Start, Midpoint and End (#5056), and the page's answers it would pass on.
  `import { frameReady, settleScrollMotionJump, visitorMovedOn } from ${renderer('lib/scroll-motion-preview')};`,
  `import { setMode } from ${renderer('lib/actions')};`,
  "window.jumps = []; window.addEventListener('canvas-scroll-motion-preview', (e) => window.jumps.push(e.detail));",
  'window.settle = settleScrollMotionJump;',
  'window.movedOn = visitorMovedOn;',
  'window.frameReady = frameReady;',
  'window.setMode = setMode;',
  'window.editor = () => { const s = useStore.getState(); return { mode: s.mode, selection: s.selection && s.selection.nodeId, dockOpen: s.dockOpen }; };',
  'window.patch = (p) => flushSync(() => useStore.setState(p));'
].join('\n');

/** The preload bridge: every call answers nothing. */
const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    // An edit is kept for the test to read, and answered only when the test says (window.answer).
    apply: (_, __, args) => (path === 'project.apply' ? (window.calls.push(args), new Promise((r) => window.answers.push(r))) : any(''))
  });
  window.calls = [];
  window.answers = [];
  let revision = 1;
  window.answer = () => window.answers.shift()({ ok: true, revision: ++revision, results: [{}] });
  window.refuse = () => window.answers.shift()({ ok: false, revision, error: { message: 'Refused by the test.' } });
  window.builder = any('');
`;

async function bundle(): Promise<string> {
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: Object.fromEntries(
        ['shared', 'engine', 'generator', 'pipeline', 'catalogue', 'agent', 'runtime'].map((n) => [`@${n}`, resolve('src', n)])
      )
    },
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'inspector-scroll-motion',
        enforce: 'pre',
        resolveId: (id, importer) =>
          id === '\0entry' ? id : id.endsWith('.css') && importer && existsSync(resolve(dirname(importer), id)) ? '\0empty' : null,
        load: (id) => (id === '\0entry' ? ENTRY : id === '\0empty' ? '' : null)
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The Inspector did not bundle');
  return chunk.code;
}

const apply = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;

/** Home of the business starter with a top-level container, a container inside it, and a container in a list. */
function project() {
  const s0 = createStarterState('business', 'Rise Studio', false);
  const home = s0.site.homePageId;
  const owner: OwnerRef = { kind: 'page', id: home };
  const outer = applyOperations(s0, [{ type: 'node.insert', owner, parentId: null, index: 0, primitive: 'container' } as EditOperation]);
  const box = outer.results[0].nodeId as string;
  const inner = applyOperations(outer.state, [{ type: 'node.insert', owner, parentId: box, primitive: 'container' } as EditOperation]);
  const nested = inner.results[0].nodeId as string;
  // A list under the container, by hand: only where its item sits matters here.
  const s = structuredClone(inner.state);
  const tree = s.pages[home];
  tree.nodes.n_loop = { id: 'n_loop', kind: 'repeat', list: { $query: { collectionId: 'posts' } }, children: ['n_item'] } as never;
  tree.nodes.n_item = { id: 'n_item', kind: 'element', tag: 'div', children: [] } as never;
  (tree.nodes[box] as ElementNode).children.push('n_loop');
  return { s, home, owner, box, nested, item: 'n_item' };
}

const RISE = { preset: 'rise', distance: 24, start: 0, end: 80 };

describe.skipIf(!browserInstalled)('scroll motion in the Inspector (#5054)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];
  const { s, home, owner, box, nested, item } = project();
  const rising = apply(s, { type: 'node.setScrollMotion', owner: { kind: 'page', id: home }, nodeId: box, motion: RISE } as EditOperation);
  const lifting = apply(s, { type: 'node.setContent', owner, nodeId: box, field: 'appear', value: 'lift' });

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(async () => {
    context = await browser.newContext({ viewport: { width: 800, height: 1400 } });
    context.setDefaultTimeout(5_000);
    page = await context.newPage();
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script })
        : route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><meta charset="utf-8"><body><div id="root"></div><script>${BRIDGE}</script><script src="/app.js"></script>`
          })
    );
    await page.goto(`${SITE}/`);
    await page.evaluate(() => localStorage.setItem('section:prim-advanced', '1'));
    await page.evaluate((list) => (globalThis as unknown as { packs: (l: unknown) => void }).packs(list), listThemes() as unknown);
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  const show = (state: ProjectState, nodeId: string, patch: Record<string, unknown> = {}) =>
    page.evaluate(
      ([st, sel, more]) =>
        (globalThis as unknown as { show: (a: unknown, b: unknown) => void }).show(st, { leftTab: null, selection: sel, ...more }),
      [state, { owner, instancePath: [], nodeId }, patch] as const
    );
  /** The Motion choice: how the container moves, None, Enter once or On scroll. */
  const kinds = () => page.getByRole('radiogroup', { name: 'Motion', exact: true });
  const kind = (name: 'None' | 'Enter once' | 'On scroll') => kinds().getByRole('radio', { name, exact: true });
  const chosenKind = () => kinds().getByRole('radio', { checked: true }).textContent();
  /** What the Motion choice says under it. */
  const kindHint = () => page.locator('.field', { has: kinds() }).locator('.field-hint');
  const effect = () => page.getByRole('combobox', { name: 'Effect', exact: true });
  const entrance = () => page.getByRole('combobox', { name: 'Entrance', exact: true });
  const number = (name: string) => page.getByRole('textbox', { name, exact: true });
  /** What a control's description says: the text of each element its aria-describedby names, in order. */
  const description = (control: Locator) =>
    control.evaluate((el) => {
      // Run in the page: the DOM's types are not this program's.
      const e = el as unknown as {
        getAttribute(n: string): string | null;
        ownerDocument: { getElementById(id: string): { textContent: string } | null };
      };
      return (e.getAttribute('aria-describedby') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => e.ownerDocument.getElementById(id)?.textContent ?? '')
        .join(' ');
    });
  /** The edits sent since the last call, one list of operations each. */
  const sent = () => page.evaluate<unknown[][]>('window.calls.map((c) => c[0].operations)');
  const reset = () => page.evaluate('window.calls.length = 0');
  const optionsOf = (select: Locator) =>
    select.locator('option').evaluateAll((os) =>
      // Run in the page: the DOM's types are not this program's.
      os.map((o) => {
        const option = o as unknown as { textContent: string; disabled: boolean };
        return { label: option.textContent, disabled: option.disabled };
      })
    );
  /** The summary line a closed Advanced section shows, as part of its button's name. */
  const summary = () => page.getByRole('button', { name: /^Advanced/ }).innerText();
  const HELD = /A change to this container’s motion is waiting for you to save it or put it aside/;
  const SAVING = 'Waiting for the last change to its motion to be saved.';
  const motionOf = (id: string, m: unknown) => ({ type: 'node.setScrollMotion' as const, owner, nodeId: id, motion: m });
  const appearOf = (value: string | null) => ({ type: 'node.setContent' as const, owner, nodeId: box, field: 'appear', value });

  it('offers every scroll motion on a top-level container and on one inside it, and sets the default rise in one edit', async () => {
    for (const id of [box, nested]) {
      await show(s, id, at(s, 7));
      await reset();
      expect(await chosenKind()).toBe('None');
      // Only what the choice takes shows: no effect or distance until it moves with the scroll.
      expect(await effect().count()).toBe(0);
      expect(await number('Distance (px)').count()).toBe(0);
      await kind('On scroll').click();
      await expect.poll(sent).toEqual([[motionOf(id, RISE)]]);
      // Planned on the project as shown: a rise set elsewhere meanwhile refuses it rather than being replaced.
      expect(await page.evaluate('window.calls[0][0].expectedRevision')).toBe(7);
      await answer();
      // Saved, it offers every preset, a slide included: both are reached from the page's top level through containers.
      const moving = apply(s, motionOf(id, RISE) as EditOperation);
      await show(moving, id, at(moving, 100));
      expect(await chosenKind()).toBe('On scroll');
      expect(await effect().inputValue()).toBe('rise');
      expect(await optionsOf(effect())).toEqual([
        { label: 'Rise', disabled: false },
        { label: 'Fade', disabled: false },
        { label: 'Scale', disabled: false },
        { label: 'Slide left', disabled: false },
        { label: 'Slide right', disabled: false }
      ]);
    }
  });

  it('sets each other preset in one edit, with a distance only for a rise or a slide', async () => {
    let revision = 0;
    for (const [preset, expected, travels] of [
      ['fade', { preset: 'fade', start: 0, end: 80 }, false],
      ['scale', { preset: 'scale', start: 0, end: 80 }, false],
      ['slide-left', { ...RISE, preset: 'slide-left' }, true],
      ['slide-right', { ...RISE, preset: 'slide-right' }, true]
    ] as const) {
      // Each shown at a revision past the last save's, so the control has nothing on its way.
      await show(rising, box, at(rising, (revision += 100)));
      await reset();
      await effect().selectOption(preset);
      await expect.poll(sent).toEqual([[motionOf(box, expected)]]);
      await answer();
      // Shown saved: a distance to set only for a preset that travels.
      const saved = withMotion(s, expected);
      await show(saved, box, at(saved, (revision += 100)));
      expect(await effect().inputValue()).toBe(preset);
      expect(await number('Distance (px)').count()).toBe(travels ? 1 : 0);
    }
  });

  const TUNED = { preset: 'rise', distance: 32, start: 10, end: 70 };
  const withMotion = (st: ProjectState, m: unknown) =>
    apply(st, { type: 'node.setScrollMotion', owner, nodeId: box, motion: m } as EditOperation);
  const tuned = withMotion(s, TUNED);

  const answer = () => page.evaluate('window.answer()');
  const step = (m: unknown) => [{ type: 'node.setScrollMotion', owner, nodeId: box, motion: m }];

  const editable = (name: string) => number(name).isEditable();
  /** The window's project at `revision`, as the store holds it. */
  const at = (state: ProjectState, revision: number) => ({ snapshot: { workspaceKey: 'w', state, revision } });

  it('shows the saved rise, and waits for each number’s save to land before the next builds on it', async () => {
    await show(tuned, box);
    await reset();
    expect(await chosenKind()).toBe('On scroll');
    expect(await effect().inputValue()).toBe('rise');
    expect(await number('Distance (px)').inputValue()).toBe('32');
    expect(await number('Start (%)').inputValue()).toBe('10');
    expect(await number('End (%)').inputValue()).toBe('70');

    // Nothing is sent while typing, only on Enter.
    await number('Distance (px)').fill('40');
    expect(await sent()).toEqual([]);
    await number('Distance (px)').press('Enter');
    await expect.poll(sent).toEqual([step({ ...TUNED, distance: 40 })]);
    // While it is on its way, and once answered until the project shows it, nothing is built on the old rise.
    await expect.poll(() => editable('Start (%)')).toBe(false);
    // The effect and the Motion choice wait too, in the keyboard's reach, each saying why.
    expect(await effect().getAttribute('aria-disabled')).toBe('true');
    expect(await description(effect())).toContain(SAVING);
    expect(await kind('None').getAttribute('aria-disabled')).toBe('true');
    expect(await kind('None').getAttribute('aria-description')).toBe(SAVING);
    await answer();
    await page.waitForTimeout(100);
    expect(await editable('Start (%)')).toBe(false);
    // A fresh copy of the project as it was before the save is not the project with it.
    await show(structuredClone(tuned), box, at(tuned, 1));
    await page.waitForTimeout(100);
    expect(await editable('Start (%)')).toBe(false);
    // The project shows the new distance, and a change made elsewhere to Start: End builds on both.
    const later = withMotion(s, { ...TUNED, distance: 40, start: 25 });
    await show(later, box, at(later, 2));
    await expect.poll(() => editable('End (%)')).toBe(true);
    await number('End (%)').fill('60');
    await number('End (%)').press('Enter');
    await expect.poll(sent).toEqual([step({ ...TUNED, distance: 40 }), step({ ...TUNED, distance: 40, start: 25, end: 60 })]);
  });

  it('switches a saved motion to another preset in one edit, keeping its range, and its distance between presets that travel', async () => {
    await show(tuned, box, at(tuned, 3));
    await reset();
    await effect().selectOption('slide-left');
    await expect.poll(sent).toEqual([step({ ...TUNED, preset: 'slide-left' })]);
    expect(await page.evaluate('window.calls[0][0].expectedRevision')).toBe(3);
    await answer();
    // A fade travels no distance: it is dropped, and its field goes. (Shown at a revision past the save's.)
    const fading = withMotion(s, { preset: 'fade', start: 10, end: 70 });
    await show(fading, box, at(fading, 100));
    await reset();
    expect(await effect().inputValue()).toBe('fade');
    await expect.poll(() => number('Distance (px)').count()).toBe(0);
    expect(await number('Start (%)').inputValue()).toBe('10');
    await page.getByText(/Fades in from transparent as it scrolls into view/).waitFor();
    expect(await summary()).toContain('Fade on scroll');
    // From one that doesn't travel to one that does, the default distance.
    await effect().selectOption('rise');
    await expect.poll(sent).toEqual([step({ preset: 'rise', distance: 24, start: 10, end: 70 })]);
    await answer();
    // The range is typed over a fade as over a rise.
    await show(fading, box, at(fading, 200));
    await reset();
    await number('End (%)').fill('90');
    await number('End (%)').press('Enter');
    await expect.poll(sent).toEqual([step({ preset: 'fade', start: 10, end: 90 })]);
  });

  it('holds a number typed over a rise changed meanwhile for the author, and keeps one that no longer fits unsaved', async () => {
    const short = withMotion(s, { ...TUNED, start: 10, end: 30 });
    await show(short, box, at(short, 1));
    await reset();
    // Start 20 fits the rise as typing began; End moves to 60 elsewhere before it is saved.
    await number('Start (%)').fill('20');
    const moved = withMotion(s, { ...TUNED, start: 10, end: 60 });
    await show(moved, box, at(moved, 2));
    await number('Start (%)').press('Enter');
    // Built on the rise as typing began, the guard sees the rise changed and holds it: nothing is written over.
    await kindHint().getByText(HELD).waitFor();
    expect(await sent()).toEqual([]);
  });

  it('says why a number that fits only a rise changed meanwhile is not saved, and never sends it on that rise', async () => {
    const short = withMotion(s, { ...TUNED, start: 10, end: 30 });
    await show(short, box, at(short, 1));
    await reset();
    // Start 40 is past the end as typing began; End moves to 60 elsewhere, where it would fit.
    await number('Start (%)').fill('40');
    const moved = withMotion(s, { ...TUNED, start: 10, end: 60 });
    await show(moved, box, at(moved, 2));
    await number('Start (%)').press('Enter');
    await page.getByText(/The scroll motion changed while you typed, so this no longer fits it/).waitFor();
    await page.waitForTimeout(600);
    await page.getByText(/The scroll motion changed while you typed, so this no longer fits it/).waitFor();
    expect(await sent()).toEqual([]);
    // Typed again over the rise as it is now, it is saved, and the note goes.
    await number('Start (%)').fill('40');
    expect(await page.getByText(/The scroll motion changed while you typed/).count()).toBe(0);
    await number('Start (%)').press('Enter');
    await expect.poll(sent).toEqual([step({ ...TUNED, start: 40, end: 60 })]);
    expect(await page.getByText(/Not saved\./).count()).toBe(0);
  });

  it('holds a number corrected after another number of the rise was saved, rather than undoing that save', async () => {
    await show(tuned, box, at(tuned, 1));
    await reset();
    // Start 90 is refused and kept in its field, typed over the rise as it was.
    await number('Start (%)').fill('90');
    await number('Start (%)').press('Enter');
    await page.getByText(/Start before it ends, below 70%/).waitFor();
    // Distance is saved meanwhile, and shown.
    await number('Distance (px)').fill('40');
    await number('Distance (px)').press('Enter');
    await expect.poll(sent).toHaveLength(1);
    await answer();
    const saved40 = withMotion(s, { ...TUNED, distance: 40 });
    await show(saved40, box, at(saved40, 2));
    // Start corrected: built on the rise as its typing began, it would put the distance back, so it is held instead.
    await expect.poll(() => editable('Start (%)')).toBe(true);
    await number('Start (%)').fill('20');
    await number('Start (%)').press('Enter');
    await kindHint().getByText(HELD).waitFor();
    expect(await sent()).toEqual([step({ ...TUNED, distance: 40 })]);
  });

  it('lets a refused number go: the next builds on the rise as saved', async () => {
    await show(tuned, box);
    await reset();
    await number('Distance (px)').fill('40');
    await number('Distance (px)').press('Enter');
    await expect.poll(sent).toHaveLength(1);
    await page.evaluate('window.refuse()');
    await expect.poll(() => editable('Start (%)')).toBe(true);
    await number('Start (%)').fill('20');
    await number('Start (%)').press('Enter');
    await expect.poll(sent).toEqual([step({ ...TUNED, distance: 40 }), step({ ...TUNED, start: 20 })]);
  });

  it('waits while a change to the rise is held for the author, saying why', async () => {
    const key = fieldKey([{ type: 'node.setScrollMotion', owner, nodeId: box, motion: null } as EditOperation]);
    const heldEdit = {
      id: 1,
      seq: 1,
      key,
      workspace: 'w',
      operations: step({ ...TUNED, distance: 40 }),
      label: 'Set scroll motion',
      base: [TUNED],
      place: 'Home',
      text: '40',
      phase: 'waiting'
    };
    await show(tuned, box, { heldEdits: [heldEdit] });
    await kindHint().getByText(HELD).waitFor();
    expect(await editable('Distance (px)')).toBe(false);
    // The effect and each Motion choice wait, still focusable, and say why to the keyboard.
    expect(await effect().getAttribute('aria-disabled')).toBe('true');
    expect(await description(effect())).toMatch(HELD);
    for (const name of ['None', 'Enter once', 'On scroll'] as const) {
      expect(await kind(name).getAttribute('aria-disabled')).toBe('true');
      expect(await kind(name).getAttribute('aria-description')).toMatch(HELD);
    }
    await show(tuned, box, { heldEdits: [] });
    await expect.poll(() => editable('Distance (px)')).toBe(true);
    expect(await effect().getAttribute('aria-disabled')).toBe(null);
    expect(await kind('None').getAttribute('aria-disabled')).toBe(null);
  });

  it('refuses what can’t be saved, saying why, and sends nothing for it or for an unchanged value', async () => {
    await show(tuned, box);
    await reset();
    // Out of range, not a whole number, or a start and end out of order: refused, said why, and never sent.
    for (const [name, text, why] of [
      ['Distance (px)', '65', /from 1 to 64/],
      ['Distance (px)', '0', /from 1 to 64/],
      ['Distance (px)', '2.5', /whole number of pixels/],
      ['Start (%)', '70', /Start before it ends, below 70%/],
      ['Start (%)', '90', /Start before it ends, below 70%/],
      ['End (%)', '10', /End after it starts, above 10%/],
      ['End (%)', '101', /from 0 to 100/]
    ] as const) {
      await number(name).fill(text);
      await number(name).press('Enter');
      await page.getByText(why).waitFor();
      await number(name).press('Escape');
    }
    expect(await sent()).toEqual([]);
    // The same distance with its unit is no change.
    await number('Distance (px)').fill('32px');
    await number('Distance (px)').press('Enter');
    await number('End (%)').focus();
    await page.waitForTimeout(200);
    expect(await sent()).toEqual([]);
    // A valid End, with its unit, is sent whole.
    await number('End (%)').fill('90%');
    await number('End (%)').press('Enter');
    await expect.poll(sent).toEqual([[{ type: 'node.setScrollMotion', owner, nodeId: box, motion: { ...TUNED, end: 90 } }]]);
  });

  it('turns the rise off with None in one edit, planned on the project as shown, and names it in the Advanced summary while it plays', async () => {
    await show(rising, box, at(rising, 4));
    await reset();
    expect(await summary()).toContain('Rise on scroll');
    await kind('None').click();
    await expect.poll(sent).toEqual([[motionOf(box, null)]]);
    expect(await page.evaluate('window.calls[0][0].expectedRevision')).toBe(4);
  });

  it('switches a container with an entrance of its own to On scroll in one edit that clears that entrance', async () => {
    await show(lifting, box, at(lifting, 5));
    await reset();
    expect(await chosenKind()).toBe('Enter once');
    expect(await entrance().inputValue()).toBe('lift');
    // It enters once: nothing of a scroll motion is offered beside it.
    expect(await effect().count()).toBe(0);
    await kind('On scroll').click();
    // One edit, so one Undo gives the entrance back and takes the rise away: the entrance goes first, since the engine
    // takes no scroll motion while one is set.
    await expect.poll(sent).toEqual([[appearOf(null), motionOf(box, RISE)]]);
    expect(await page.evaluate('window.calls[0][0].expectedRevision')).toBe(5);
    await answer();
    // A site's motion style is no conflict: scroll motion takes the place of the entrance it gives, with nothing to clear.
    const site = apply(s, { type: 'token.setMotion', motion: { entrance: 'lift', speed: 'standard' } });
    await show(site, box, at(site, 100));
    await reset();
    expect(await chosenKind()).toBe('Enter once');
    await kind('On scroll').click();
    await expect.poll(sent).toEqual([[motionOf(box, RISE)]]);
  });

  it('switches a container that moves with the scroll to Enter once in one edit that removes its scroll motion, and gives each kind back what it had', async () => {
    await show(tuned, box, at(tuned, 6));
    await reset();
    expect(await chosenKind()).toBe('On scroll');
    // It moves with the scroll: no entrance is offered beside it.
    expect(await entrance().count()).toBe(0);
    await kind('Enter once').click();
    // Nothing to follow, so it starts from a fade; the scroll motion goes in the same edit.
    await expect.poll(sent).toEqual([[motionOf(box, null), appearOf('fade')]]);
    expect(await page.evaluate('window.calls[0][0].expectedRevision')).toBe(6);
    await answer();
    // Given a lift, then back to On scroll: the motion it had comes back, not the default, and the lift goes.
    const lifted = apply(s, appearOf('lift') as EditOperation);
    await show(lifted, box, at(lifted, 100));
    await reset();
    await kind('On scroll').click();
    await expect.poll(sent).toEqual([[appearOf(null), motionOf(box, TUNED)]]);
    await answer();
    // And back to Enter once: the lift it had comes back.
    await show(tuned, box, at(tuned, 200));
    await reset();
    await kind('Enter once').click();
    await expect.poll(sent).toEqual([[motionOf(box, null), appearOf('lift')]]);
  });

  it('offers rise, fade and scale in a list, and sets one in one edit (#5379)', async () => {
    await show(s, item, at(s, 7));
    await reset();
    expect(await chosenKind()).toBe('None');
    await kind('On scroll').click();
    await expect.poll(sent).toEqual([[motionOf(item, RISE)]]);
    await answer();
    const listed = structuredClone(s);
    (listed.pages[home].nodes[item] as ElementNode).scrollMotion = RISE as never;
    await show(listed, item, at(listed, 100));
    await reset();
    expect(await optionsOf(effect())).toEqual([
      { label: 'Rise', disabled: false },
      { label: 'Fade', disabled: false },
      { label: 'Scale', disabled: false }
    ]);
    expect(await description(effect())).toContain('Each copy of it, in every placement or item, moves as it scrolls into view itself');
    await effect().selectOption('fade');
    await expect.poll(sent).toEqual([[motionOf(item, { preset: 'fade', start: 0, end: 80 })]]);
  });
  it('shows a list’s rise with no jumps, and offers only removal of a slide left there (#5379)', async () => {
    const listed = structuredClone(s);
    (listed.pages[home].nodes[item] as ElementNode).scrollMotion = RISE as never;
    await show(listed, item);
    expect(await effect().inputValue()).toBe('rise');
    // An item is drawn once for each entry: there is no one place to scroll to.
    expect(await page.getByRole('group', { name: 'Preview at', exact: true }).count()).toBe(0);
    const left = structuredClone(s);
    (left.pages[home].nodes[item] as ElementNode).scrollMotion = { ...RISE, preset: 'slide-left' } as never;
    await show(left, item);
    await reset();
    await page.getByText(/Kept, but it doesn’t play here: inside a list/).waitFor();
    // Nothing to choose or tune for it: only its removal.
    expect(await kinds().count()).toBe(0);
    expect(await effect().count()).toBe(0);
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.poll(sent).toEqual([[motionOf(item, null)]]);
  });
  it('names a rise in a list in the summary, and none where none plays', async () => {
    await show(s, box);
    expect(await summary()).not.toContain('on scroll');
    const listed = structuredClone(s);
    (listed.pages[home].nodes[item] as ElementNode).scrollMotion = RISE as never;
    await show(listed, item);
    expect(await summary()).toContain('Rise on scroll');
    const left = structuredClone(s);
    (left.pages[home].nodes[item] as ElementNode).scrollMotion = { ...RISE, preset: 'slide-left' } as never;
    await show(left, item);
    expect(await summary()).not.toContain('on scroll');
  });

  it('gives a container edited by hand to have both a way out either way: remove the scroll motion, or choose On scroll to clear the entrance', async () => {
    const both = structuredClone(lifting);
    (both.pages[home].nodes[box] as ElementNode).scrollMotion = RISE as never;
    await show(both, box, at(both, 8));
    await reset();
    // Its entrance plays, so it enters once, and says the scroll motion it keeps doesn't play.
    expect(await chosenKind()).toBe('Enter once');
    expect(await entrance().inputValue()).toBe('lift');
    expect(await effect().count()).toBe(0);
    await page.getByText(/It also keeps a rise scroll motion, which doesn’t play while it has an entrance/).waitFor();
    // The engine refuses any other entrance while the rise is kept: none is offered.
    expect((await optionsOf(entrance())).filter((o) => ['Fade', 'Lift', 'Subtle scale'].includes(o.label))).toEqual([
      { label: 'Fade', disabled: true },
      { label: 'Lift', disabled: true },
      { label: 'Subtle scale', disabled: true }
    ]);
    await page.getByRole('button', { name: 'Remove scroll motion', exact: true }).click();
    await expect.poll(sent).toEqual([[motionOf(box, null)]]);
    expect(await page.evaluate('window.calls[0][0].expectedRevision')).toBe(8);
    await answer();
    // Or the other way: On scroll clears the entrance and keeps the motion it has, in one edit.
    await show(both, box, at(both, 100));
    await reset();
    await kind('On scroll').click();
    await expect.poll(sent).toEqual([[appearOf(null), motionOf(box, RISE)]]);
  });

  it('offers an entrance again once the rise is gone, and offers a heading its entrance alone, with no scroll motion', async () => {
    await show(rising, box, at(rising, 3));
    expect(await entrance().count()).toBe(0);
    await show(s, box, at(s, 4));
    await reset();
    expect(await kind('Enter once').getAttribute('aria-disabled')).toBe(null);
    await kind('Enter once').click();
    await expect.poll(sent).toEqual([[appearOf('fade')]]);
    await answer();
    const fading = apply(s, appearOf('fade') as EditOperation);
    await show(fading, box, at(fading, 100));
    expect(await optionsOf(entrance())).toEqual([
      { label: 'Fade', disabled: false },
      { label: 'Lift', disabled: false },
      { label: 'Subtle scale', disabled: false }
    ]);
    const titled = applyOperations(s, [
      { type: 'node.insert', owner, parentId: box, primitive: 'heading', text: 'A heading' } as EditOperation
    ]);
    await show(titled.state, titled.results[0].nodeId as string);
    await entrance().waitFor();
    expect(await kinds().count()).toBe(0);
    expect(await effect().count()).toBe(0);
  });

  // Start, Midpoint and End (#5056).
  // Each button names its point and the percentage of the entry it is at ("Start 10%").
  const jumpButton = (name: 'Start' | 'Midpoint' | 'End') => page.getByRole('button', { name: new RegExp(`^${name}\\s*[\\d.]+%$`) });
  const jumps = () => page.evaluate<Array<{ id: string; point: string }>>('window.jumps');
  const editor = () => page.evaluate<{ mode: string; selection: string | null }>('window.editor()');
  const settle = (payload: Record<string, unknown>) =>
    page.evaluate((p) => (globalThis as unknown as { settle: (p: unknown) => void }).settle(p), payload);
  const focused = () =>
    page.evaluate(
      () =>
        (globalThis as unknown as { document: { activeElement: { textContent: string } | null } }).document.activeElement?.textContent ??
        null
    );
  /** What the field of Start, Midpoint and End says. */
  const jumpNote = () =>
    page
      .locator('.field', { has: page.getByRole('group', { name: 'Preview at', exact: true }) })
      .last()
      .innerText();

  it('jumps to the rise’s start, midpoint and end in Preview, keeping the container selected and the button focused', async () => {
    // The editor's screen, with the Inspector open: Preview puts the right panel away (#4051) unless it is kept.
    await show(tuned, box, { ...at(tuned, 3), screen: 'editor', dockOpen: true, rightTab: 'inspect' });
    await reset();
    await jumpButton('Start').focus();
    await page.keyboard.press('Enter');
    // Preview, with the container still selected and the Inspector beside it: the button pressed in it stays.
    expect(await editor()).toEqual({ mode: 'preview', selection: box, dockOpen: true });
    expect(await focused()).toBe('Start10%');
    const [first] = await jumps();
    expect(first.point).toBe('start');
    // The page's answer: what its CSS shows there, said beside the buttons.
    await settle({ id: first.id, point: 'start', status: 'reached', progress: 0 });
    await expect.poll(jumpNote).toContain('At its start, it is 32 px below its resting place.');

    await page.keyboard.press('Tab');
    expect(await focused()).toBe('Midpoint40%');
    await page.keyboard.press('Enter');
    const second = (await jumps())[1];
    expect(second.point).toBe('midpoint');
    // A late answer to the jump before is not this one's.
    await settle({ id: first.id, point: 'start', status: 'reached', progress: 0 });
    await expect.poll(jumpNote).not.toContain('At its start');
    await settle({ id: second.id, point: 'midpoint', status: 'reached', progress: 0.5 });
    await expect.poll(jumpNote).toContain('At its midpoint, it is 16 px below its resting place.');

    // Start pressed again, then a late answer to the first Start: the same point, but not this jump.
    await jumpButton('Start').click();
    const again = (await jumps())[2];
    await settle({ id: first.id, point: 'start', status: 'reached', progress: 0 });
    await page.waitForTimeout(50);
    expect(await jumpNote()).not.toContain('At its start');
    await settle({ id: again.id, point: 'start', status: 'reached', progress: 0 });
    await expect.poll(jumpNote).toContain('At its start, it is 32 px below its resting place.');

    await jumpButton('End').click();
    const third = (await jumps())[3];
    await settle({ id: third.id, point: 'end', status: 'reached', progress: 1 });
    await expect.poll(jumpNote).toContain('At its end, it is in its resting place.');
    await settle({ id: third.id, point: 'end', status: 'clamped', progress: 0 });
    // Answered once: a second answer to the same jump changes nothing.
    expect(await jumpNote()).toContain('At its end, it is in its resting place.');
    // Nothing is saved: a jump is a scroll of the preview.
    expect(await sent()).toEqual([]);

    // Back in Edit, the container is still selected and what was said about Preview goes.
    await page.evaluate('window.setMode("edit")');
    expect(await editor()).toEqual({ mode: 'edit', selection: box, dockOpen: true });
    await expect.poll(jumpNote).not.toContain('At its end');
    expect(await focused()).toBe('End70%');
  });

  it('says what the page found when it can’t show the point, and why it holds still', async () => {
    await show(tuned, box, at(tuned, 3));
    const cases: Array<[Record<string, unknown>, string]> = [
      [
        { status: 'clamped', progress: 1 },
        'The page can’t scroll far enough to show its start. As near as it gets, it is in its resting place.'
      ],
      [
        { status: 'clamped', progress: 0.25 },
        'The page can’t scroll far enough to show its start. As near as it gets, it is 24 px below its resting place.'
      ],
      [{ status: 'moved', progress: 1 }, 'The page didn’t stay at its start. Where it settled, the container is in its resting place.'],
      [{ status: 'focus' }, 'It holds still while part of it has the keyboard focus in the canvas.'],
      [{ status: 'reduced' }, 'It holds still while the canvas shows reduced motion.'],
      [{ status: 'unavailable' }, 'Its scroll motion isn’t showing in the canvas, so there’s nowhere to scroll to.']
    ];
    for (const [answer, words] of cases) {
      await jumpButton('Start').click();
      const { id } = (await jumps()).at(-1)!;
      await settle({ id, point: 'start', ...answer });
      await expect.poll(jumpNote).toContain(words);
    }
  });

  it('says how a fade, a scale and a slide show at the point jumped to, a slide mirrored right to left', async () => {
    const cases: Array<[unknown, Record<string, unknown>, string]> = [
      [{ preset: 'fade', start: 10, end: 70 }, { progress: 0 }, 'At its start, it is transparent.'],
      [{ preset: 'fade', start: 10, end: 70 }, { progress: 0.5 }, 'At its start, it is 50% faded in.'],
      [{ preset: 'fade', start: 10, end: 70 }, { progress: 1 }, 'At its start, it is fully shown.'],
      [{ preset: 'scale', start: 10, end: 70 }, { progress: 0 }, 'At its start, it is at 92% of its size.'],
      [{ preset: 'scale', start: 10, end: 70 }, { progress: 0.5 }, 'At its start, it is at 96% of its size.'],
      [{ preset: 'scale', start: 10, end: 70 }, { progress: 1 }, 'At its start, it is at its full size.'],
      [{ ...TUNED, preset: 'slide-left' }, { progress: 0.5 }, 'At its start, it is 16 px right of its resting place.'],
      [{ ...TUNED, preset: 'slide-left' }, { progress: 0.5, rtl: true }, 'At its start, it is 16 px left of its resting place.'],
      [{ ...TUNED, preset: 'slide-right' }, { progress: 0 }, 'At its start, it is 32 px left of its resting place.'],
      [{ ...TUNED, preset: 'slide-right' }, { progress: 0, rtl: true }, 'At its start, it is 32 px right of its resting place.']
    ];
    let revision = 10;
    for (const [m, answer, words] of cases) {
      const st = withMotion(s, m);
      await show(st, box, at(st, ++revision));
      await jumpButton('Start').click();
      const { id } = (await jumps()).at(-1)!;
      await settle({ id, point: 'start', status: 'reached', ...answer });
      await expect.poll(jumpNote).toContain(words);
    }
  });

  it('lets go of a jump when the selection, mode, page or revision changes, even away and back', async () => {
    await show(tuned, box, at(tuned, 3));
    const changes: Array<Record<string, unknown>> = [
      { selection: { owner, instancePath: [], nodeId: nested } },
      { mode: 'edit' },
      { pageId: 'elsewhere' },
      { snapshot: { workspaceKey: 'w', state: tuned, revision: 4 } }
    ];
    for (const change of changes) {
      await show(tuned, box, at(tuned, 3));
      await jumpButton('End').click();
      const { id } = (await jumps()).at(-1)!;
      // Away and straight back, before the page answers.
      await page.evaluate(
        ([away, back]) => {
          const w = globalThis as unknown as { patch: (p: unknown) => void };
          w.patch(away);
          w.patch(back);
        },
        [
          change,
          {
            selection: { owner, instancePath: [], nodeId: box },
            mode: 'preview',
            pageId: home,
            snapshot: { workspaceKey: 'w', state: tuned, revision: 3 }
          }
        ] as const
      );
      await settle({ id, point: 'end', status: 'reached', progress: 1 });
      await page.waitForTimeout(50);
      expect(await jumpNote()).not.toContain('At its end');
    }
    // One already answered goes too: what it said was about what was shown then.
    await show(tuned, box, at(tuned, 3));
    await jumpButton('End').click();
    const { id } = (await jumps()).at(-1)!;
    await settle({ id, point: 'end', status: 'reached', progress: 1 });
    await expect.poll(jumpNote).toContain('At its end');
    await page.evaluate(
      (st) => (globalThis as unknown as { patch: (p: unknown) => void }).patch({ snapshot: { workspaceKey: 'w', state: st, revision: 5 } }),
      tuned as unknown
    );
    await expect.poll(jumpNote).not.toContain('At its end');
  });

  it('lets the container a jump carried into Preview go once the visitor moves on, but not one picked while previewing', async () => {
    await show(tuned, box, at(tuned, 3));
    await jumpButton('Midpoint').click();
    const { id } = (await jumps()).at(-1)!;
    await settle({ id, point: 'midpoint', status: 'reached', progress: 0.5 });
    await expect.poll(jumpNote).toContain('At its midpoint');
    // A #section followed, Back, a link: the place the jump showed is left, and Preview selects nothing again (Canvas
    // lets go of where Edit would return to first).
    await page.evaluate('window.patch({ previewReturn: null }); window.movedOn()');
    expect(await editor()).toMatchObject({ mode: 'preview', selection: null });
    await page.evaluate('window.setMode("edit")');
    expect(await editor()).toMatchObject({ mode: 'edit', selection: null });

    // A page arriving in the frame lets go of what a jump said of the one before, but not of a jump asked for it.
    await show(tuned, box, at(tuned, 3));
    await jumpButton('End').click();
    const answered = (await jumps()).at(-1)!;
    await settle({ id: answered.id, point: 'end', status: 'reached', progress: 1 });
    await expect.poll(jumpNote).toContain('At its end');
    await page.evaluate('window.frameReady()');
    await expect.poll(jumpNote).not.toContain('At its end');
    await jumpButton('Start').click();
    const waiting = (await jumps()).at(-1)!;
    await page.evaluate('window.frameReady()');
    await settle({ id: waiting.id, point: 'start', status: 'reached', progress: 0 });
    await expect.poll(jumpNote).toContain('At its start');

    // A container picked while previewing (in Layers) is the author's own pick: it stays.
    await page.evaluate('window.setMode("edit")');
    await show(tuned, box, { ...at(tuned, 3), mode: 'preview' });
    await jumpButton('Start').click();
    await page.evaluate('window.movedOn()');
    expect(await editor()).toMatchObject({ mode: 'preview', selection: box });
  });

  it('keeps the buttons off, and focusable, while the canvas shows reduced motion or a save is on its way', async () => {
    await show(tuned, box, at(tuned, 3));
    await page.evaluate('window.patch({ canvasReducedMotion: true })');
    await expect.poll(() => jumpButton('Start').getAttribute('aria-disabled')).toBe('true');
    // Reduced by the computer's own setting, which the zoom menu can't turn off.
    await expect.poll(jumpNote).toContain('Your computer asks for reduced motion, so the canvas holds it still.');
    await jumpButton('Start').focus();
    await page.keyboard.press('Enter');
    expect(await jumps()).toEqual([]);
    expect(await editor()).toMatchObject({ mode: 'edit', selection: box });
    expect(await focused()).toBe('Start10%');

    await page.evaluate('window.patch({ canvasReducedMotion: false })');
    await expect.poll(() => jumpButton('Start').getAttribute('aria-disabled')).toBe(null);
    // The editor's own reduced motion for the canvas holds it still too.
    await page.evaluate('window.patch({ previewReducedMotion: true })');
    await expect.poll(() => jumpButton('Start').getAttribute('aria-disabled')).toBe('true');
    await expect.poll(jumpNote).toContain('Turn off Reduced motion in the zoom menu to step through it.');
    await page.evaluate('window.patch({ previewReducedMotion: false })');
    await expect.poll(() => jumpButton('Start').getAttribute('aria-disabled')).toBe(null);
    await number('Distance (px)').fill('40');
    await number('Distance (px)').press('Enter');
    await expect.poll(() => jumpButton('Midpoint').getAttribute('aria-disabled')).toBe('true');
    await expect.poll(jumpNote).toContain('Off until the change to its motion is saved.');
    await jumpButton('Midpoint').focus();
    await page.keyboard.press('Enter');
    expect(await jumps()).toEqual([]);
  });
});
