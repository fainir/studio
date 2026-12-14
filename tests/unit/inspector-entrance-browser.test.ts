/**
 * The Entrance field and its section's summary line say which entrance a section or container gets and where it comes
 * from (#3498): Site styles, the design, a choice made here or one turned off here. A section's choices are Follow, None
 * and each preset; a container's are made in its Motion field (#5936), where None turns its entrance off and Enter once
 * gives it one to follow or choose. Each is one edit. The real Inspector and store run in a real browser, over a project
 * the engine made.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OwnerRef, ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { listThemes } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { projectDesign, withoutThemeMotion } from './fixtures/packs';
import { HERO } from './fixtures/appear-designs';

// What these tests check stands apart from the motion style Foundation gives a site without its own (#3510).
withoutThemeMotion();

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://inspector-entrance.test';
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
  '};'
].join('\n');

/** The preload bridge: every call answers nothing. */
const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : any(path ? path + '.' + key : key)),
    // An edit is kept for the test to read, and saved at once, at the revision the test shows the project at.
    apply: (_, __, args) =>
      path === 'project.apply' ? (window.calls.push(args), Promise.resolve({ ok: true, revision: 1, results: [{}] })) : any('')
  });
  window.calls = [];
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
        name: 'inspector-entrance',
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

/** The business starter with a plain container and a Hero of the project's own on Home. */
function project() {
  const s0 = createStarterState('business', 'Test Studio', false);
  const home = s0.site.homePageId;
  const owner: OwnerRef = { kind: 'page', id: home };
  const def = projectDesign(s0, HERO);
  const r = applyOperations(s0, [
    { type: 'node.insert', owner, parentId: null, index: 0, definitionId: def.id },
    { type: 'node.insert', owner, parentId: null, definitionId: def.id }
  ]);
  // One placement stays; the other is detached into a plain container.
  const detached = applyOperations(r.state, [{ type: 'component.detachInstance', owner, nodeId: r.results[0].nodeId as string }]);
  const box = detached.results[0].nodeId as string;
  expect(detached.state.pages[home].nodes[box].kind).toBe('element');
  return { s: detached.state, home, owner, def, box, hero: r.results[1].nodeId as string };
}

describe.skipIf(!browserInstalled)('where an entrance comes from, in the Inspector (#3498)', { timeout: 30_000 }, () => {
  let browser: Browser;
  let script: string;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];
  const { s, home, owner, def, box, hero } = project();
  const lift = apply(s, { type: 'token.setMotion', motion: { entrance: 'lift', speed: 'standard' } });
  const choose = (st: ProjectState, nodeId: string, value: string | null) =>
    apply(st, { type: 'node.setContent', owner, nodeId, field: 'appear', value });

  beforeAll(async () => {
    [script, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(async () => {
    context = await browser.newContext({ viewport: { width: 800, height: 900 } });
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
    await page.evaluate(() => localStorage.setItem('section:advanced', '1'));
    await page.evaluate(() => localStorage.setItem('section:prim-advanced', '1'));
    await page.evaluate((list) => (globalThis as unknown as { packs: (l: unknown) => void }).packs(list), listThemes() as unknown);
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  const show = (state: ProjectState, nodeId: string) =>
    page.evaluate(
      ([st, sel]) =>
        (globalThis as unknown as { show: (a: unknown, b: unknown) => void }).show(st, {
          leftTab: null,
          selection: sel,
          // At the revision every save answers with, so a container's Motion field has no save on its way.
          snapshot: { workspaceKey: 'w', state: st, revision: 1 }
        }),
      [state, { owner: { kind: 'page', id: home }, instancePath: [], nodeId }] as const
    );
  const select = () => page.getByRole('combobox', { name: 'Entrance', exact: true });
  /** A container's Motion choice: None, Enter once or On scroll. */
  const kinds = () => page.getByRole('radiogroup', { name: 'Motion', exact: true });
  const kind = (name: 'None' | 'Enter once' | 'On scroll') => kinds().getByRole('radio', { name, exact: true });
  /**
   * What the Entrance field shows: what its note says (each part said on a line of its own apart), the choice, and each
   * option.
   */
  const field = async (state: ProjectState, nodeId: string) => {
    await show(state, nodeId);
    return select().evaluate((el) => {
      // Run in the page: the DOM's types are not this program's.
      type Part = { nodeType: number; textContent: string; classList?: { contains(c: string): boolean } };
      const box = el as unknown as {
        value: string;
        options: ArrayLike<{ textContent: string }>;
        getAttribute(n: string): string;
        ownerDocument: { getElementById(id: string): { childNodes: ArrayLike<Part> } | null };
      };
      const noteId = box
        .getAttribute('aria-describedby')
        .split(' ')
        .find((id) => id.endsWith('-note'));
      const note = noteId ? box.ownerDocument.getElementById(noteId) : null;
      const said: string[] = [''];
      for (const part of Array.from(note?.childNodes ?? [])) {
        if (part.nodeType === 1 && part.classList?.contains('field-hint-note')) said.push(part.textContent, '');
        else said[said.length - 1] += part.textContent;
      }
      return {
        said: said.filter(Boolean),
        chosen: box.value,
        options: Array.from(box.options, (o) => o.textContent)
      };
    });
  };
  /** What a container's Motion field shows: the kind chosen, what it says under it, and its Entrance field, if any. */
  const motion = async (state: ProjectState, nodeId: string) => {
    await show(state, nodeId);
    const hint = page.locator('.field', { has: kinds() }).locator('.field-hint');
    return {
      kind: await kinds().getByRole('radio', { checked: true }).textContent(),
      hint: (await hint.count()) ? await hint.textContent() : '',
      entrance: (await select().count()) ? await field(state, nodeId) : null
    };
  };
  const options = (follow: string) => [`Follow (${follow})`, 'None', 'Fade', 'Lift', 'Subtle scale'];
  /** A container's: None is a choice of Motion, not of its entrance. */
  const boxOptions = (follow: string) => [`Follow (${follow})`, 'Fade', 'Lift', 'Subtle scale'];
  const PLAYS = 'Plays once, the first time it scrolls into view.';
  const ENTERS = 'Plays once as it first scrolls into view.';
  /** The summary line a closed Advanced section shows, as part of its button's name. */
  const summary = () => page.getByRole('button', { name: /^Advanced/ }).innerText();

  it('names each source on a section and a container, with what following gives', async () => {
    // A section: what following gives is named in the choice to follow it, and a choice of its own says what it replaces.
    expect(await field(s, hero)).toEqual({ said: [], chosen: '', options: options('no entrance') });
    expect(await field(lift, hero)).toEqual({ said: [PLAYS], chosen: '', options: options('Lift, from Site styles') });
    expect(await field(choose(lift, hero, 'fade'), hero)).toEqual({
      said: ['Set here, in place of Lift from Site styles.', PLAYS],
      chosen: 'fade',
      options: options('Lift, from Site styles')
    });
    expect(await field(choose(lift, hero, 'none'), hero)).toEqual({
      said: ['Turned off here, in place of Lift from Site styles.'],
      chosen: 'none',
      options: options('Lift, from Site styles')
    });
    // A container: no motion, an entrance it follows or sets, or one turned off, each its own Motion choice.
    expect(await motion(s, box)).toEqual({ kind: 'None', hint: 'It shows in its place, with no motion.', entrance: null });
    expect(await motion(lift, box)).toEqual({
      kind: 'Enter once',
      hint: '',
      entrance: { said: [ENTERS], chosen: '', options: boxOptions('Lift, from Site styles') }
    });
    expect(await motion(choose(lift, box, 'fade'), box)).toEqual({
      kind: 'Enter once',
      hint: '',
      entrance: {
        said: [`${ENTERS} Set here, in place of Lift from Site styles.`],
        chosen: 'fade',
        options: boxOptions('Lift, from Site styles')
      }
    });
    expect(await motion(choose(lift, box, 'none'), box)).toEqual({
      kind: 'None',
      hint: 'Turned off here, in place of Lift from Site styles.',
      entrance: null
    });
    const designed = apply(lift, {
      type: 'node.setContent',
      owner: { kind: 'component', id: def.id },
      nodeId: def.tree!.rootIds[0],
      field: 'appear',
      value: 'fade'
    });
    expect(await field(designed, hero)).toEqual({ said: [PLAYS], chosen: '', options: options('Fade, from the design') });
    expect(await field(choose(designed, hero, 'none'), hero)).toEqual({
      said: ['Turned off here, in place of Fade from the design.'],
      chosen: 'none',
      options: options('Fade, from the design')
    });
    expect(await field(choose(designed, hero, 'lift'), hero)).toEqual({
      said: ['Set here, in place of Fade from the design.', PLAYS],
      chosen: 'lift',
      options: options('Fade, from the design')
    });
    await show(designed, hero);
    expect(await summary()).toContain('Fade, from the design');
    await show(choose(designed, hero, 'lift'), hero);
    expect(await summary()).toContain('Lift, set here');
    const still = apply(s, { type: 'token.setMotion', motion: { entrance: 'none', speed: 'standard' } });
    expect(await field(still, hero)).toEqual({ said: [], chosen: '', options: options('None, from Site styles') });
  });

  it('says the entrance and its source in the section’s summary line', async () => {
    for (const id of [box, hero]) {
      await show(lift, id);
      expect(await summary()).toContain('Lift, from Site styles');
      await show(choose(lift, id, 'none'), id);
      expect(await summary()).toContain('None, turned off here');
      await show(s, id);
      expect(await summary()).not.toMatch(/Lift|None|Fade|Subtle|from|here/);
    }
  });

  it('writes one edit for a preset, None and Follow', async () => {
    /** Each way to choose: a preset or Follow in the select, or, on a container, None and Follow from None in Motion. */
    const pick = async (how: string) => {
      if (how === 'motion:none') await kind('None').click();
      else if (how === 'motion:enter') await kind('Enter once').click();
      else await select().selectOption(how);
    };
    for (const [id, cases] of [
      [
        hero,
        [
          [lift, 'fade', 'fade'],
          // The inherited preset, chosen: an override all the same.
          [lift, 'lift', 'lift'],
          [lift, 'none', 'none'],
          [choose(lift, hero, 'fade'), '', null],
          [choose(lift, hero, 'none'), '', null]
        ]
      ],
      [
        box,
        [
          [lift, 'fade', 'fade'],
          [lift, 'lift', 'lift'],
          // None in Motion turns the entrance it follows off.
          [lift, 'motion:none', 'none'],
          [choose(lift, box, 'fade'), '', null],
          // Enter once from None follows what it inherits again.
          [choose(lift, box, 'none'), 'motion:enter', null]
        ]
      ]
    ] as const) {
      for (const [from, how, value] of cases) {
        await show(from, id);
        await page.evaluate('window.calls.length = 0');
        await pick(how);
        await expect.poll(() => page.evaluate('window.calls.length')).toBe(1);
        const sent = await page.evaluate<string>('JSON.stringify(window.calls[0])');
        expect(sent).toContain(JSON.stringify([{ type: 'node.setContent', owner, nodeId: id, field: 'appear', value }]));
        // Its own undo step: nothing joins it to the change before.
        expect(sent).not.toContain('coalesceKey');
      }
    }
  });

  it('offers a lift’s direction and any entrance’s delay as choices under the entrance, each one edit (#3509)', async () => {
    const group = (label: 'Direction' | 'Delay (steps)') =>
      page.getByTestId('entrance-options').getByRole('radiogroup', { name: label, exact: true });
    const sent = async (label: 'Direction' | 'Delay (steps)', choice: string) => {
      await page.evaluate('window.calls.length = 0');
      await group(label).getByRole('radio', { name: choice, exact: true }).click();
      await expect.poll(() => page.evaluate('window.calls.length')).toBe(1);
      return page.evaluate<string>('JSON.stringify(window.calls[0][0].operations)');
    };
    /** Each choice by its name, with what its tooltip says (a choice that follows says what it follows), and the one chosen. */
    const options = (label: 'Direction' | 'Delay (steps)') =>
      group(label)
        .getByRole('radio')
        .evaluateAll((els) =>
          els.map((el) => {
            // Run in the page: the DOM's types are not this program's.
            const b = el as unknown as { textContent: string; getAttribute(n: string): string | null };
            const said = b.getAttribute('aria-description');
            return `${b.getAttribute('aria-label') ?? b.textContent}${said ? ` (${said})` : ''}${b.getAttribute('aria-checked') === 'true' ? ' *' : ''}`;
          })
        );
    // No entrance: nothing to change.
    await show(s, box);
    expect(await page.getByTestId('entrance-options').count()).toBe(0);
    // A fade waits, but has no direction.
    await show(choose(s, box, 'fade'), box);
    expect(await group('Direction').count()).toBe(0);
    expect(await options('Delay (steps)')).toEqual(['None *', '1 step', '2 steps', '3 steps']);
    expect(await sent('Delay (steps)', '2 steps')).toBe(
      JSON.stringify([{ type: 'node.setContent', owner, nodeId: box, field: 'appearDelay', value: 2 }])
    );
    // A lift chooses its direction too; a container starts from below.
    await show(choose(s, box, 'lift'), box);
    expect(await options('Direction')).toEqual(['From below *', 'From above']);
    expect(await sent('Direction', 'From above')).toBe(
      JSON.stringify([{ type: 'node.setContent', owner, nodeId: box, field: 'appearFrom', value: 'above' }])
    );
    // A section following the site's motion style is timed by its own choices too (#3497), from what its design has.
    await show(lift, hero);
    expect(await options('Direction')).toEqual(['Follow (As the design has it: from below) *', 'From below', 'From above']);
    expect(await options('Delay (steps)')).toEqual([
      'Follow (As the design has it: no delay) *',
      'No delay',
      '1 step',
      '2 steps',
      '3 steps'
    ]);
    // A placement follows its design's choices until it makes its own, below and none included.
    const root = (field: 'appear' | 'appearFrom' | 'appearDelay', value: unknown) => ({
      type: 'node.setContent' as const,
      owner: { kind: 'component' as const, id: def.id },
      nodeId: def.tree!.rootIds[0],
      field,
      value
    });
    const designed = apply(s, root('appear', 'lift'), root('appearFrom', 'above'), root('appearDelay', 1));
    await show(designed, hero);
    expect(await options('Direction')).toEqual(['Follow (As the design has it: from above) *', 'From below', 'From above']);
    expect(await options('Delay (steps)')).toEqual(['Follow (As the design has it: 1 step) *', 'No delay', '1 step', '2 steps', '3 steps']);
    expect(await sent('Direction', 'From below')).toBe(
      JSON.stringify([{ type: 'node.setContent', owner, nodeId: hero, field: 'appearFrom', value: 'below' }])
    );
    expect(await sent('Delay (steps)', 'No delay')).toBe(
      JSON.stringify([{ type: 'node.setContent', owner, nodeId: hero, field: 'appearDelay', value: 0 }])
    );
    await show(apply(designed, { type: 'node.setContent', owner, nodeId: hero, field: 'appearDelay', value: 3 }), hero);
    expect(await options('Delay (steps)')).toEqual(['Follow (As the design has it: 1 step)', 'No delay', '1 step', '2 steps', '3 steps *']);
    expect(await sent('Delay (steps)', 'Follow')).toBe(
      JSON.stringify([{ type: 'node.setContent', owner, nodeId: hero, field: 'appearDelay', value: null }])
    );
  });
});
