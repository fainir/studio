/**
 * Design captures of the Review Inbox (#4345, #5958): working through a writer's revision, from the list of what came
 * in to the copy that would land. Opt-in: it runs only with DESIGN_CAPTURE_DIR set, and writes one PNG per state, size
 * and theme there (`<state>--<size>--<theme>.png`). It never runs in CI.
 *
 *   DESIGN_CAPTURE_DIR=/abs/dir npx vitest run --project browser tests/unit/review-inbox-capture-browser.test.ts
 *   DESIGN_CAPTURE_ONLY=mixed-open,simple narrows it to some states.
 *
 * The dialog is the real one, with the app's own styles, against a bridge that answers as the main process would. Its
 * inbox holds five threads; the second version of an About page carries a writer's note, an Editor's recommendation, a
 * photograph and three places both the owner and the writer rewrote, each compared with Studio's own diffText. A
 * second thread is a single straightforward change.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { diffText, type DiffRow } from '@shared/editorial/diff';
import type { ReviewDetail, ReviewInbox, ReviewPlace, ReviewThread } from '@shared/editorial/review';

const OUT = process.env.DESIGN_CAPTURE_DIR ?? '';
const ONLY = (process.env.DESIGN_CAPTURE_ONLY ?? '').split(',').filter(Boolean);
const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://review-inbox.test';
const renderer = (path: string) => JSON.stringify(resolve('src/renderer/src', path));

const SIZES = {
  laptop: { width: 1280, height: 800 },
  large: { width: 1920, height: 1080 }
} as const;
const THEMES = ['light', 'dark'] as const;

const ENTRY = [
  `import ${renderer('styles/index.css')};`,
  "import { createElement as h } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { flushSync } from 'react-dom';",
  `import { ReviewInboxDialog } from ${renderer('panels/ReviewInbox')};`,
  `import { useStore } from ${renderer('store')};`,
  'const state = window.__project;',
  "flushSync(() => useStore.setState({ screen: 'editor', mode: 'edit', pageId: state.site.homePageId, snapshot: { state, revision: 1, workspaceKey: 'w1', conflicts: [], recentExports: [], diagnostics: [], history: { canUndo: false, canRedo: false } }, selection: null, modal: null }));",
  "flushSync(() => createRoot(document.getElementById('root')).render(h(ReviewInboxDialog, { opening: 'w1' })));"
].join('\n');

/** The preload bridge: the Review Inbox's requests answer from what the harness set. */
const BRIDGE = `
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: () => any('')
  });
  const photo = () => Uint8Array.from(atob(window.__photo), (c) => c.charCodeAt(0));
  const answers = {
    editorialReviewList: () => ({ ok: true, value: window.__inbox }),
    editorialReviewDetail: (_, ref) => ({ ok: true, value: window.__details[ref.submissionId] }),
    editorialReviewMedia: () => ({ ok: true, value: { mediaType: 'image/jpeg', bytes: photo() } }),
    editorialReviewDecide: () => ({ ok: true, value: { status: 'done', message: 'Approved.' } })
  };
  const project = new Proxy({}, {
    get: (_, key) => (Object.hasOwn(answers, key) ? (...args) => Promise.resolve(answers[key](...args)) : any('project.' + String(key)))
  });
  const on = () => () => undefined;
  const base = any('');
  window.builder = new Proxy({}, {
    get: (_, key) => (key === 'project' ? project : key === 'on' ? on : key === 'platform' ? 'darwin' : base[key])
  });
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
        name: 'review-inbox-capture',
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

// ---- The inbox ----

const MAILBOX = 'mb_studio00000000000000';
const ref = (submissionId: string) => ({ mailboxId: MAILBOX, submissionId });
const at = (day: number, hour: number) => Date.UTC(2026, 11, day, hour);
const round = (submissionId: string, n: number, over: Partial<ReviewThread['rounds'][number]> = {}): ReviewThread['rounds'][number] => ({
  ref: ref(submissionId),
  round: n,
  sentAt: at(7, 3 + n),
  state: 'waiting',
  note: null,
  photos: 0,
  recommendations: [],
  unattended: null,
  replySent: null,
  ...over
});
const thread = (over: Partial<ReviewThread> & Pick<ReviewThread, 'key' | 'title' | 'where' | 'writer' | 'rounds'>): ReviewThread => ({
  target: 'page-copy',
  mode: 'assigned',
  collectionId: null,
  waiting: true,
  ...over
});

const ABOUT = thread({
  key: 'gr_sam/as_about',
  title: 'Rewrite the About page',
  where: 'About',
  writer: { name: 'Sam Rivers', role: 'author' },
  rounds: [
    round('su_about2', 2, {
      note: 'Shortened the introduction. I also added the new hours and a photograph of the studio.',
      photos: 1,
      recommendations: [
        {
          editor: 'Eve Long',
          decision: 'accept',
          feedback: 'The new introduction is much warmer. Check the workshop time before going live.',
          at: at(7, 6)
        }
      ]
    }),
    round('su_about1', 1, { state: 'changes-requested', replySent: true, note: 'A first go at a warmer About page.' })
  ]
});
const CLASSES = thread({
  key: 'gr_maya/as_classes',
  title: 'Summer classes',
  where: 'Workshops',
  writer: { name: 'Maya Chou', role: 'contributor' },
  rounds: [round('su_classes1', 1, { sentAt: at(8, 1) })]
});
const VISIT = thread({
  key: 'gr_james/as_visit',
  title: 'Visit our workshop',
  where: 'Contact',
  writer: { name: 'James Edwards', role: 'contributor' },
  rounds: [round('su_visit1', 1, { sentAt: at(8, 4) })]
});
const TABLEWARE = thread({
  key: 'gr_ana/as_tableware',
  title: 'A new line of tableware',
  target: 'entry',
  mode: 'create',
  where: 'Shop',
  collectionId: 'shop',
  writer: { name: 'Ana Diaz', role: 'author' },
  rounds: [round('su_tableware1', 1, { sentAt: at(9, 2) })]
});
const STORY = thread({
  key: 'gr_sam/as_story',
  title: 'Write a new entry for Stories',
  target: 'entry',
  mode: 'create',
  where: 'Stories',
  collectionId: 'stories',
  writer: { name: 'Sam Rivers', role: 'author' },
  rounds: [round('su_story1', 1, { state: 'approved', replySent: true, sentAt: at(3, 5) })],
  waiting: false
});
const INBOX: ReviewInbox = {
  waiting: { all: 4, entries: 1, pages: 3, byCollection: { shop: 1 } },
  threads: [ABOUT, CLASSES, VISIT, TABLEWARE, STORY]
};

/** A text field compared, as the main process compares it: Studio's own word diff. */
const text = (label: string, before: string, after: string, place?: string): DiffRow => ({
  label,
  changed: before !== after,
  value: { kind: 'text', ops: diffText(before, after) },
  ...(place ? { place } : {})
});

// The About page's introduction: where the writer started, the owner's copy now, and the writer's.
const FIELDS = [
  {
    place: 'prop:n_intro:heading',
    label: 'Heading',
    start: 'Start a new project with us',
    mine: 'Start a new project at the studio',
    writer: 'See what we make in the studio'
  },
  {
    place: 'prop:n_intro:text',
    label: 'Introduction',
    start: 'We run weekend pottery classes on the river.',
    mine: 'We run small weekend pottery classes on the river.',
    writer: 'Join us for a Saturday pottery class by the river.'
  },
  {
    place: 'prop:n_intro:hours',
    label: 'Opening hours',
    start: 'Visit the studio on Fridays and Saturdays from 10am until 3pm.',
    mine: 'Visit the studio on Saturdays from 9am until 3pm.',
    writer: 'Our doors open on Saturdays at 10am.'
  }
] as const;
const BUTTON = { place: 'prop:n_intro:cta', label: 'Button', value: 'Reserve a place' };

const ABOUT_PLACES: ReviewPlace[] = FIELDS.map((f, i) => ({
  place: f.place,
  label: f.label,
  state: 'conflict',
  current: `${4 + i}.c${i}`,
  yours: [text(f.label, f.start, f.mine, f.place)],
  theirs: [text(f.label, f.start, f.writer, f.place)],
  asIs: [text(f.label, f.mine, f.mine, f.place)]
}));

const ABOUT_DETAIL: ReviewDetail = {
  ref: ABOUT.rounds[0].ref,
  thread: { ...ABOUT, rounds: undefined, waiting: undefined } as unknown as ReviewDetail['thread'],
  round: ABOUT.rounds[0],
  compare: 'current',
  sections: [
    {
      title: 'Studio introduction',
      rows: [...FIELDS.map((f) => text(f.label, f.mine, f.writer, f.place)), text(BUTTON.label, BUTTON.value, BUTTON.value, BUTTON.place)]
    }
  ],
  places: ABOUT_PLACES,
  photos: [{ attachmentId: 'at_studio', name: 'riverside-studio.jpg', mediaType: 'image/jpeg', width: 1536, height: 1024 }],
  actions: ['accept-draft', 'approve', 'reject', 'request-changes'],
  publishes: false,
  blocked: null,
  tells: true,
  interrupted: false,
  effect: 'Approving changes the page’s words. Accepting it as a draft keeps the changes here until you approve them.'
};
const ABOUT_FIRST: ReviewDetail = {
  ...ABOUT_DETAIL,
  ref: ABOUT.rounds[1].ref,
  round: ABOUT.rounds[1],
  sections: [
    {
      title: 'Studio introduction',
      rows: [
        text('Heading', FIELDS[0].mine, 'Come and make something at the studio', FIELDS[0].place),
        text('Introduction', FIELDS[1].mine, FIELDS[1].mine, FIELDS[1].place),
        text('Opening hours', FIELDS[2].mine, FIELDS[2].mine, FIELDS[2].place),
        text(BUTTON.label, BUTTON.value, BUTTON.value, BUTTON.place)
      ]
    }
  ],
  places: [],
  photos: [],
  actions: [],
  effect: ''
};
const CLASSES_DETAIL: ReviewDetail = {
  ref: CLASSES.rounds[0].ref,
  thread: { ...CLASSES, rounds: undefined, waiting: undefined } as unknown as ReviewDetail['thread'],
  round: CLASSES.rounds[0],
  compare: 'current',
  sections: [
    {
      title: 'Summer timetable',
      rows: [
        text('Heading', 'Summer classes', 'Summer classes', 'prop:n_summer:heading'),
        text(
          'Summary',
          'Six-week wheel classes run on Tuesday evenings through July and August.',
          'Six-week wheel classes run on Tuesday and Thursday evenings through July and August.',
          'prop:n_summer:summary'
        ),
        text(
          'Price',
          '£180 for six weeks, clay and firing included',
          '£180 for six weeks, clay and firing included',
          'prop:n_summer:price'
        ),
        text('Button', 'Book a place', 'Book a place', 'prop:n_summer:cta')
      ]
    }
  ],
  places: [],
  photos: [],
  actions: ['accept-draft', 'approve', 'reject', 'request-changes'],
  publishes: false,
  blocked: null,
  tells: true,
  interrupted: false,
  effect: 'Approving changes the page’s words. Accepting it as a draft keeps the changes here until you approve them.'
};
const DETAILS: Record<string, ReviewDetail> = {
  su_about2: ABOUT_DETAIL,
  su_about1: ABOUT_FIRST,
  su_classes1: CLASSES_DETAIL,
  su_visit1: {
    ...CLASSES_DETAIL,
    ref: VISIT.rounds[0].ref,
    thread: { ...VISIT } as unknown as ReviewDetail['thread'],
    round: VISIT.rounds[0]
  },
  su_tableware1: {
    ...CLASSES_DETAIL,
    ref: TABLEWARE.rounds[0].ref,
    thread: { ...TABLEWARE } as unknown as ReviewDetail['thread'],
    round: TABLEWARE.rounds[0]
  },
  su_story1: {
    ...CLASSES_DETAIL,
    ref: STORY.rounds[0].ref,
    thread: { ...STORY } as unknown as ReviewDetail['thread'],
    round: STORY.rounds[0],
    actions: [],
    effect: ''
  }
};

// ---- States ----

const conflict = (p: Page, label: string) => p.getByRole('radiogroup', { name: new RegExp(`^${label}`) });
const pick = async (p: Page, label: string, side: 'Keep yours' | 'Use the writer’s') => {
  await conflict(p, label).locator('label').filter({ hasText: side }).first().click();
};

interface State {
  name: string;
  act: (p: Page) => Promise<void>;
  /** Text that must be on screen before the picture is taken. */
  shows: string;
}

const STATES: State[] = [
  { name: 'mixed-open', act: async () => undefined, shows: 'Rewrite the About page' },
  {
    // Two decisions made, the opening hours still to choose: scrolled down to them.
    name: 'mixed-second',
    act: async (p) => {
      await pick(p, 'Heading', 'Use the writer’s');
      await pick(p, 'Introduction', 'Keep yours');
      // As the owner gets there: the footer's way to what approval still waits for.
      await p.getByRole('button', { name: 'Go to choice' }).click();
    },
    shows: 'Opening hours'
  },
  {
    // Every choice made, scrolled to the copy that would land and the photograph.
    name: 'mixed-settled',
    act: async (p) => {
      await pick(p, 'Heading', 'Use the writer’s');
      await pick(p, 'Introduction', 'Keep yours');
      await pick(p, 'Opening hours', 'Keep yours');
      await p.getByRole('button', { name: 'Read the final text' }).click();
    },
    shows: 'riverside-studio.jpg'
  },
  {
    // A reply composed before deciding, at the foot of the round.
    name: 'mixed-reply',
    act: async (p) => {
      const note = p.getByLabel('Note to the writer');
      await note.fill('Could the hours say we open at 9am? The rest of the introduction reads well.');
      await note.evaluate((el) => el.scrollIntoView({ block: 'end' }));
    },
    shows: 'Note to the writer'
  },
  {
    // The same two decisions, with the edits marked: the precise account beside the words.
    name: 'mixed-edits',
    act: async (p) => {
      await pick(p, 'Heading', 'Use the writer’s');
      await pick(p, 'Introduction', 'Keep yours');
      await p.getByRole('radio', { name: 'Changes' }).click();
    },
    shows: 'Opening hours'
  },
  {
    // The photograph opened to look at properly.
    name: 'mixed-photo',
    act: async (p) => {
      const open = p.getByRole('button', { name: /larger$/ });
      await expect.poll(() => open.isEnabled()).toBe(true);
      await open.click();
    },
    shows: 'riverside-studio.jpg'
  },
  {
    name: 'mixed-v1',
    act: async (p) => {
      await p
        .getByRole('dialog')
        .getByRole('radio', { name: /Version 1/ })
        .or(p.getByRole('button', { name: /^Version 1/ }))
        .first()
        .click();
      await p.getByText('A first go at a warmer About page.').waitFor();
    },
    shows: 'A first go at a warmer About page.'
  },
  {
    name: 'simple',
    act: async (p) => {
      await p.getByRole('button', { name: /^Summer classes/ }).click();
      await p.getByRole('heading', { name: 'Summer classes' }).waitFor();
    },
    shows: 'Tuesday and Thursday'
  }
];

describe.skipIf(!browserInstalled || !OUT)('Review Inbox design captures (#5958)', { timeout: 600_000 }, () => {
  let browser: Browser;
  let built: { script: string; styles: string };
  const project = createStarterState('blank', 'Riverside Pottery', false);
  const json = (v: unknown) => JSON.stringify(v ?? null).replace(/</g, '\\u003c');
  const photo = readFileSync('tests/fixtures/sample-photos/studio.jpg').toString('base64');

  beforeAll(async () => {
    mkdirSync(OUT, { recursive: true });
    built = await bundle();
    browser = await chromium.launch({ headless: true });
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);

  const open = async (size: keyof typeof SIZES, theme: (typeof THEMES)[number]): Promise<Page> => {
    const context = await browser.newContext({ viewport: SIZES[size], reducedMotion: 'reduce', colorScheme: theme });
    const p = await context.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: built.script });
      if (path === '/app.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: built.styles });
      const given = [
        `window.__project = ${json(project)};`,
        `window.__inbox = ${json(INBOX)};`,
        `window.__details = ${json(DETAILS)};`,
        `window.__photo = ${json(photo)};`
      ].join('');
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html data-appearance="${theme}"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script>${BRIDGE}${given}</script><script src="/app.js"></script></body></html>`
      });
    });
    await p.goto(`${SITE}/`);
    await p
      .getByRole('heading', { name: 'Rewrite the About page' })
      .waitFor({ timeout: 15_000 })
      .catch((e: Error) => {
        throw new Error(errors.length ? errors.join('\n') : e.message);
      });
    if (errors.length) throw new Error(errors.join('\n'));
    return p;
  };

  it('writes every state at every size in both themes', async () => {
    const states = STATES.filter((s) => !ONLY.length || ONLY.includes(s.name));
    const written: string[] = [];
    for (const state of states)
      for (const size of Object.keys(SIZES) as Array<keyof typeof SIZES>)
        for (const theme of THEMES) {
          const p = await open(size, theme);
          await state.act(p);
          const dialog = p.getByRole('dialog');
          await dialog.getByText(state.shows).first().waitFor();
          // Settled: no round still being read, and every photo on screen decoded.
          await expect.poll(() => dialog.locator('[aria-busy="true"], .spinner').count()).toBe(0);
          await expect
            .poll(() =>
              p.evaluate(() =>
                [...document.querySelectorAll<HTMLImageElement>('.review-photo img')].every((i) => i.complete && i.naturalWidth > 0)
              )
            )
            .toBe(true);
          await p.mouse.move(1, 1);
          await p.evaluate(() => document.fonts.ready);
          await p.waitForTimeout(150);
          const file = join(OUT, `${state.name}--${size}--${theme}.png`);
          await p.screenshot({ path: file });
          written.push(file);
          await p.context().close();
        }
    const made = readdirSync(OUT).filter((f) => f.endsWith('.png'));
    for (const file of written) expect(made).toContain(file.slice(OUT.length + 1));
    expect(written.length).toBe(states.length * Object.keys(SIZES).length * THEMES.length);
  });
});
