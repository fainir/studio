/**
 * Design captures of Contributor links (#4344, #5959): the list of a project's links and the form a new one is made in.
 * Opt-in: it runs only with DESIGN_CAPTURE_DIR set, and writes one PNG per state and appearance there
 * (`<state>--<appearance>.png`). It never runs in CI.
 *
 *   DESIGN_CAPTURE_DIR=/abs/dir npx vitest run --project browser tests/unit/contributors-dialog-capture-browser.test.ts
 *   DESIGN_CAPTURE_ONLY=list-busy,setup-pair-top narrows it to some states.
 *
 * The dialog is the real one with the app's styles, against a bridge that answers as the main process would (as
 * contributors-dialog-browser.test.ts does): a first invitation and a busy roster, a Contributor and an Author with an
 * Editor reviewing their work, with and without a publishing host, and both at a short window driven from the keyboard.
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ContributorLink, ContributorsView, ContributorTargets } from '@shared/editorial/management';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';

const OUT = process.env.DESIGN_CAPTURE_DIR ?? '';
const ONLY = (process.env.DESIGN_CAPTURE_ONLY ?? '').split(',').filter(Boolean);
const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://contributors-capture.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { ContributorsDialog } from ${renderer('panels/ContributorsDialog')};`,
  `import { useStore } from ${renderer('store')};`,
  'const state = window.__project;',
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'edit', pageId: state.site.homePageId, snapshot: { state, revision: 1, workspaceKey: 'w1', conflicts: [], recentExports: [], diagnostics: [], history: { canUndo: false, canRedo: false } }, selection: null }));",
  "flushSync(() => createRoot(document.getElementById('root')).render(h(ContributorsDialog, { opening: 'w1', collectionId: window.__collectionId })));"
].join('\n');

/** The preload bridge: the Contributors requests answer from the fixture; every other call answers nothing. */
const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: () => any('')
  });
  const answers = {
    editorialContributors: () => ({ ok: true, value: window.__view }),
    editorialTargets: () => ({ ok: true, value: window.__targets }),
    editorialCopyLink: () => ({ ok: true, value: null })
  };
  const project = new Proxy({}, {
    get: (_, key) => (Object.hasOwn(answers, key) ? (...args) => Promise.resolve(answers[key](...args)) : any('project.' + String(key)))
  });
  const base = any('');
  window.builder = new Proxy({}, { get: (_, key) => (key === 'project' ? project : key === 'platform' ? 'darwin' : base[key]) });
`;

async function bundle(): Promise<{ script: string; styles: string }> {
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
        name: 'contributors-capture',
        enforce: 'pre',
        resolveId: (id) => (id === '\0entry' ? id : null),
        load: (id) => (id === '\0entry' ? ENTRY : null)
      }
    ],
    build: {
      write: false,
      minify: false,
      cssCodeSplit: false,
      rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } }
    }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const files = (Array.isArray(out) ? out[0] : out).output;
  const chunk = files.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The dialog did not bundle');
  const styles = files.map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : '')).join('\n');
  return { script: chunk.code, styles };
}

const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2026, 11, 14, 9);

const write = (title: string) => ({ target: 'entry' as const, mode: 'create' as const, title });
const revise = (title: string) => ({ target: 'entry' as const, mode: 'assigned' as const, title });

/** A link as the main process gives it, with what a later view may add (the reviewer pairing, the note) passed as is. */
const link = (over: Partial<ContributorLink> & Record<string, unknown>): ContributorLink =>
  ({
    grantId: 'gr_sam',
    generation: 1,
    name: 'Sam Rivers',
    role: 'contributor',
    authorId: null,
    allowAttachments: false,
    expiresAt: NOW + 7 * DAY,
    days: 7,
    assignments: [write('Write a new entry for Stories')],
    state: 'unclaimed',
    revokePending: false,
    checked: true,
    policy: { autoAccept: false, autoDeploy: null },
    copyable: true,
    reviewer: null,
    reviews: [],
    note: '',
    ...over
  }) as ContributorLink;

const HOST = { bindingId: 'b_site1', label: 'harbour on Vercel' };

const bound = (links: ContributorLink[], over: Partial<Extract<ContributorsView, { state: 'bound' }>> = {}): ContributorsView => ({
  state: 'bound',
  relay: 'https://siteorigin.link',
  provisioned: true,
  links,
  host: HOST,
  statusProblem: null,
  room: 32 - links.length,
  ...over
});

/** A busy roster: links at every stage, an Author paired with the Editor who reviews her, and one whose host changed. */
const BUSY: ContributorLink[] = [
  link({
    grantId: 'gr_mina',
    name: 'Mina Patel',
    role: 'author',
    authorId: 'au_mina1',
    allowAttachments: true,
    days: 30,
    expiresAt: NOW + 27 * DAY,
    state: 'claimed',
    copyable: false,
    assignments: [revise('Revise the copy of About'), write('Write a new entry for Stories'), revise('Revise “Spring open day”')],
    policy: { autoAccept: true, autoDeploy: 'b_site1' },
    reviewer: { grantId: 'gr_james', name: 'James Lane' },
    note: 'Please use our new studio opening hours throughout and include a landscape image for the invitation. Keep the About copy under 200 words, and mention the harbour walk in the spring piece. Drafts by Friday if you can; James will read them first.'
  }),
  link({
    grantId: 'gr_james',
    name: 'James Lane',
    role: 'editor',
    days: 30,
    expiresAt: NOW + 20 * 60 * 60_000,
    state: 'unclaimed',
    copyable: true,
    assignments: [],
    reviews: [{ grantId: 'gr_mina', name: 'Mina Patel' }]
  }),
  link({ grantId: 'gr_sam', name: 'Sam Rivers', expiresAt: NOW + 15 * 60 * 60_000 }),
  link({
    grantId: 'gr_ana',
    name: 'Ana Diaz',
    role: 'author',
    authorId: 'au_ana1',
    allowAttachments: true,
    state: 'claimed',
    copyable: false,
    expiresAt: NOW + 5 * DAY,
    assignments: [write('Write a new entry for Events'), revise('Revise “Summer menu”')],
    // On for a host the project no longer publishes to.
    policy: { autoAccept: true, autoDeploy: 'b_gone1' }
  }),
  link({ grantId: 'gr_pat', name: 'Pat Morgan', state: 'pending', copyable: false }),
  link({
    grantId: 'gr_kai',
    name: 'Kai Okafor',
    role: 'editor',
    state: 'claimed',
    copyable: false,
    expiresAt: NOW + 2 * DAY,
    assignments: [revise('Revise the text of Visit us'), write('Write a new page: Privacy policy')],
    policy: { autoAccept: false, autoDeploy: null }
  }),
  link({ grantId: 'gr_lee', name: 'Lee Anderson', state: 'revoked', revokePending: true, copyable: false }),
  link({ grantId: 'gr_robin', name: 'Robin Stone', state: 'revoked', copyable: false }),
  link({ grantId: 'gr_old', name: 'Jo Byrne', state: 'expired', expiresAt: NOW - 3 * DAY, copyable: false })
];

const TARGETS: ContributorTargets = {
  collections: [
    {
      id: 'stories',
      name: 'Stories',
      entries: [
        { id: 'en_story1', title: 'Spring open day' },
        { id: 'en_story2', title: 'Meet the bakers' },
        { id: 'en_story3', title: 'A morning at the harbour' }
      ]
    },
    { id: 'events', name: 'Events', entries: [{ id: 'en_event1', title: 'Summer menu' }] }
  ],
  prosePages: [
    { id: 'pg_about001', title: 'About' },
    { id: 'pg_visit001', title: 'Visit us' }
  ],
  copyPages: [
    { id: 'pg_about001', title: 'About' },
    { id: 'pg_home0001', title: 'Home' }
  ],
  authors: [
    { id: 'au_ana1', name: 'Ana Diaz' },
    { id: 'au_mina1', name: 'Mina Patel' }
  ]
};

const PAIR_NOTE = 'Please use our new studio opening hours throughout and include a landscape image for the invitation.';

/** Fill the form as an owner would: an Author with an Editor, what they write, the note, and the rest. */
async function fillPair(p: Page, { many = false, auto = true }: { many?: boolean; auto?: boolean } = {}): Promise<void> {
  await p.getByRole('button', { name: 'New link' }).first().click();
  await p.getByLabel('Who it is for').waitFor();
  await p
    .getByRole('combobox', { name: 'What they can write' })
    .locator('option', { hasText: 'Spring open day' })
    .waitFor({ state: 'attached' });
  await p.getByLabel('Who it is for').fill('Mina Patel');
  await p.getByRole('radio', { name: 'Author' }).click();
  await p.getByLabel('Ask an Editor to review').fill('James Lane');
  const add = p.getByLabel('What they can write');
  for (const label of ['The copy of About, field by field', 'New entries in Stories', 'Spring open day']) await add.selectOption({ label });
  if (many)
    for (const label of ['Meet the bakers', 'A morning at the harbour', 'New entries in Events', 'Summer menu', 'The text of Visit us'])
      await add.selectOption({ label });
  await p.getByLabel('Note for the writer').fill(PAIR_NOTE);
  await p.getByLabel('Credit their posts to').selectOption({ label: 'Mina Patel' });
  await p.getByRole('radio', { name: '30 days' }).click();
  await p.getByText('Let them attach photos').click();
  if (auto) {
    await p.getByRole('radio', { name: 'Auto-accept' }).click();
    await p.getByText(/^Auto-deploy to /).click();
  }
}

const scrollBody = (p: Page, to: 'top' | 'middle' | 'bottom') =>
  p.evaluate(
    `(() => { const b = document.querySelector('.modal-body'); b.scrollTop = ${JSON.stringify(to)} === 'top' ? 0 : ${JSON.stringify(
      to
    )} === 'bottom' ? b.scrollHeight : (b.scrollHeight - b.clientHeight) / 2; b.dispatchEvent(new Event('scroll')); })()`
  );

interface Scene {
  name: string;
  view: ContributorsView;
  collectionId?: string;
  height?: number;
  /** Bring the dialog to the state the capture shows. */
  set?: (p: Page) => Promise<unknown>;
  /** What must be on screen before the capture is taken. */
  ready: string;
}

const SCENES: Scene[] = [
  { name: 'list-first', view: bound([]), ready: 'text=No links yet' },
  { name: 'list-busy', view: bound(BUSY, { room: 23 }), ready: '.contributors-row >> nth=8' },
  {
    name: 'list-busy-end',
    view: bound(BUSY, { room: 23 }),
    ready: '.contributors-row >> nth=8',
    set: (p) => scrollBody(p, 'bottom')
  },
  {
    name: 'list-nohost',
    view: bound(
      BUSY.filter((l) => ['gr_ana', 'gr_sam', 'gr_robin'].includes(l.grantId)),
      { host: null }
    ),
    ready: '.contributors-row >> nth=2'
  },
  {
    name: 'list-short-keyboard',
    view: bound(BUSY, { room: 23 }),
    height: 560,
    ready: '.contributors-row >> nth=8',
    set: async (p) => {
      // Tab from the dialog's first stop until a row's control has focus, as a keyboard user reaches the roster.
      for (let i = 0; i < 40; i++) {
        await p.keyboard.press('Tab');
        const inRow = await p.evaluate<boolean>("!!document.activeElement?.closest('.contributors-row:nth-child(4)')");
        if (inRow) break;
      }
    }
  },
  {
    name: 'setup-first',
    view: bound([]),
    collectionId: 'stories',
    ready: 'text=Make link and copy it',
    set: async (p) => {
      await p.getByLabel('Who it is for').fill('Sam Rivers');
    }
  },
  {
    name: 'setup-pair-top',
    view: bound(BUSY.slice(2, 5)),
    ready: '.contributors-row',
    set: async (p) => {
      await fillPair(p);
      await scrollBody(p, 'top');
    }
  },
  {
    name: 'setup-pair-middle',
    view: bound(BUSY.slice(2, 5)),
    ready: '.contributors-row',
    set: async (p) => {
      await fillPair(p, { many: true });
      await scrollBody(p, 'middle');
    }
  },
  {
    name: 'setup-pair-bottom',
    view: bound(BUSY.slice(2, 5)),
    ready: '.contributors-row',
    set: async (p) => {
      await fillPair(p);
      await scrollBody(p, 'bottom');
    }
  },
  {
    name: 'setup-nohost-review',
    view: bound(BUSY.slice(2, 5), { host: null }),
    ready: '.contributors-row',
    set: async (p) => {
      await fillPair(p, { auto: false });
      await scrollBody(p, 'bottom');
    }
  },
  {
    name: 'setup-short-keyboard',
    view: bound(BUSY.slice(2, 5)),
    height: 560,
    ready: '.contributors-row',
    set: async (p) => {
      await fillPair(p);
      await p.getByLabel('Note for the writer').focus();
      // Onward from the note by keyboard, to the duration choice, as the owner reaches the link's settings.
      for (let i = 0; i < 2; i++) await p.keyboard.press('Tab');
    }
  }
];
const APPEARANCES = ['light', 'dark'] as const;

describe.skipIf(!OUT || !browserInstalled)('design captures of Contributor links', { timeout: 900_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  const project = applyOperations(createStarterState('blank', 'Harbour', false), [
    { type: 'author.create', authorId: 'au_ana1', name: 'Ana Diaz' } as EditOperation,
    { type: 'author.create', authorId: 'au_mina1', name: 'Mina Patel' } as EditOperation
  ]).state;
  const json = (v: unknown) => JSON.stringify(v ?? null).replace(/</g, '\\u003c');

  beforeAll(async () => {
    mkdirSync(OUT, { recursive: true });
    [built, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  it('captures every state in both appearances', async () => {
    const scenes = SCENES.filter((s) => !ONLY.length || ONLY.includes(s.name));
    const written: string[] = [];
    for (const appearance of APPEARANCES) {
      for (const scene of scenes) {
        const context = await browser.newContext({
          viewport: { width: 1280, height: scene.height ?? 900 },
          deviceScaleFactor: 1,
          reducedMotion: 'reduce'
        });
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.clock.install({ time: NOW });
        await page.route(`${SITE}/**`, (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
          if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
          const given = [
            `window.__project = ${json(project)};`,
            `window.__view = ${json(scene.view)};`,
            `window.__targets = ${json(TARGETS)};`,
            `window.__collectionId = ${json(scene.collectionId)} ?? undefined;`
          ].join('');
          return route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html data-appearance="${appearance}"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body style="margin:0;background:var(--bg)"><div id="root"></div><script>${BRIDGE}${given}</script><script src="/app.js"></script></body></html>`
          });
        });
        await page.goto(`${SITE}/`);
        await page.getByRole('dialog').waitFor();
        await page.locator(scene.ready).first().waitFor();
        await page.evaluate('document.fonts.ready.then(() => true)');
        await scene.set?.(page);
        // The pointer leaves the dialog, so no control shows a hover it was left on by the last click.
        await page.mouse.move(2, 2);
        await page.waitForTimeout(200);
        const box = await page.getByRole('dialog').boundingBox();
        if (!box) throw new Error(`${scene.name}: the dialog did not draw`);
        const viewport = page.viewportSize()!;
        const x = Math.max(0, box.x - 12);
        const y = Math.max(0, box.y - 12);
        const file = resolve(OUT, `${scene.name}--${appearance}.png`);
        await page.screenshot({
          path: file,
          clip: { x, y, width: Math.min(viewport.width - x, box.width + 24), height: Math.min(viewport.height - y, box.height + 24) }
        });
        expect(errors, `${scene.name} ${appearance}`).toEqual([]);
        await context.close();
        written.push(file);
      }
    }
    // Counted, never trusted: every capture is on disk and has something in it.
    for (const f of written) expect(statSync(f).size, f).toBeGreaterThan(10_000);
    expect(readdirSync(OUT).filter((f) => f.endsWith('.png')).length).toBeGreaterThanOrEqual(written.length);
  });
});
