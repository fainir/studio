// Design capture for reconciling a code component's source with its Properties in the code workspace (#5954,
// SourceModal.tsx's CodePropsNote): one default changed in the code alone, and a mixed edit (two defaults changed,
// three props the code takes that no property declares, one property it no longer reads), each from the Svelte source
// and from the Properties tab, at a wide window with Files, Preview and Checks open and at a laptop window with the
// preview put away; then the mixed edit part settled (everything taken from the code) and all settled.
// Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/code-props-sync.mjs
//
// Each state is checked on screen after it settles and the harness throws rather than write an image of a state that
// did not render. Files are named `{state}--{theme}.png`.
import { _electron as electron } from 'playwright';
import { linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openAppSettings } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('code props sync capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'code-props-sync');
mkdirSync(OUT, { recursive: true });
const WORK = realpathSync(mkdtempSync(join(tmpdir(), 'so-design-cps-')));
const THEMES = (process.env.DESIGN_CAPTURE_THEMES ?? 'light,dark').split(',');
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const WIDE = { width: 1600, height: 960 };
const LAPTOP = { width: 1280, height: 800 };

const BODY = (lines) => `
  let now = $state(Date.now());
  $effect(() => {
    const tick = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(tick);
  });

  const left = $derived(Math.max(0, new Date(opensAt).getTime() - now));
  const units = $derived([
    ['days', Math.floor(left / 86_400_000)],
    ['hours', Math.floor(left / 3_600_000) % 24],
    ['minutes', Math.floor(left / 60_000) % 60]
  ]);
</script>

<section class="open">
  <p class="eyebrow">Lark &amp; Light</p>
  <h2>{heading}</h2>
  <div class="units">
    {#each units as [label, value] (label)}
      <div class="unit"><strong>{value}</strong><span>{label}</span></div>
    {/each}
  </div>
${lines}
</section>

<style>
  .open {
    display: grid;
    align-content: center;
    min-height: 24rem;
    padding: 4rem 1.5rem;
    text-align: center;
    background: #1f2a2e;
    color: #f4efe6;
  }
  .eyebrow {
    color: #e3a75b;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    font-size: 0.75rem;
  }
  .units {
    display: flex;
    justify-content: center;
    gap: 2.5rem;
    margin: 2rem 0;
  }
  .unit strong {
    display: block;
    font-size: 3rem;
    font-variant-numeric: tabular-nums;
  }
</style>
`;
const NOTE = 'Stop by the studio for coffee and a tour with the team.';
const SAVED = `<script>
  let {
    heading = 'Our winter open house',
    opensAt = '2027-01-16T10:00',
    note = '${NOTE}'
  } = $props();
${BODY('  <p class="note">{note}</p>')}`;
// One default changed in the code alone.
const SINGLE = SAVED.replace("heading = 'Our winter open house'", "heading = 'The next open studio'");
// Two defaults changed, three new props, and Note no longer read.
const MIXED = `<script>
  let {
    heading = 'The next open studio',
    opensAt = '2027-01-23T10:00',
    venue = 'The showroom',
    address = '12 Harbour Lane',
    booking = 'Drop in from ten'
  } = $props();
${BODY('  <p class="note">{venue}, {address}. {booking}.</p>')}`;
const PROPERTIES = {
  heading: { type: 'string', label: 'Heading', default: 'Our winter open house' },
  opensAt: { type: 'string', label: 'Opens at', default: '2027-01-16T10:00' },
  note: { type: 'string', label: 'Note', default: NOTE }
};

// DESIGN_CAPTURE_USER_DATA keeps the app's data (its website tools above all) between runs, so a run after the first
// skips their install; without it each run starts from nothing.
const USER_DATA = process.env.DESIGN_CAPTURE_USER_DATA ?? join(WORK, 'userdata');
const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, SITEORIGIN_USER_DATA: USER_DATA, OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
await win.setViewportSize(WIDE);
await win.waitForSelector('.welcome', { timeout: 120000 });
await win.emulateMedia({ reducedMotion: 'reduce' });
const frame = win.frameLocator('.frame-box iframe');
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));

/** The reconciliation's own element, whatever form it takes. */
const SYNC = '.code-props-sync';

/** Capture the workspace dialog in each theme; every `checks` selector must be visible then. */
async function shot(state, checks, { themes = THEMES } = {}) {
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await win.mouse.move(2, 2);
    // No tooltip from a focused control lies over what is captured.
    await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await pause(500);
    for (const check of [].concat(checks)) {
      const visible = await win
        .locator(check)
        .first()
        .isVisible()
        .catch(() => false);
      if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    }
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
}

/** Replace the editor's document the way a paste does, so no auto-indent rewrites the fixture. */
async function setDoc(text) {
  await tab('Svelte source');
  await win.locator('.code-workspace .cm-content').click();
  await win.keyboard.press(`${MOD}+A`);
  await win.keyboard.insertText(text);
  // Back to the top, where the code takes its props.
  await win.keyboard.press(`${MOD}+Home`);
  await pause(150);
}
async function tab(name) {
  await win
    .locator('.code-workspace')
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();
  await pause(500);
}
/** The live check reports on the code as it stands and the reconciliation shows. */
async function settle() {
  await win.locator(SYNC).first().waitFor({ timeout: 30000 });
  await pause(1500);
}

// A busy Mac holds the first load of every newly installed native binary (the bundler's) for its policy check, which
// can take Vite past the preview's start limit. The project's copies are swapped for links to this checkout's own,
// already loaded (the main checkout's first, when this is a worktree), and the preview's own Try again starts it again.
const checkouts = [
  (() => {
    try {
      return dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim());
    } catch {
      return null;
    }
  })(),
  process.cwd()
].filter((c, i, all) => c && all.indexOf(c) === i);
/** Swap each native binary npm wrote under `root` for a link to the same file in a checkout; how many were swapped. */
function relinkNative(root) {
  if (process.platform !== 'darwin') return 0;
  let n = 0;
  const walk = (d) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const at = join(d, e.name);
      if (e.isDirectory()) walk(at);
      else if (
        e.isFile() &&
        (e.name.endsWith('.node') || e.name.endsWith('.dylib') || /[/\\]@esbuild[/\\][^/\\]+[/\\]bin[/\\]esbuild$/.test(at))
      ) {
        const inside = at.lastIndexOf(`node_modules`);
        if (inside < 0) continue;
        for (const checkout of checkouts) {
          const mine = join(checkout, at.slice(inside));
          try {
            const theirs = statSync(at);
            const ours = statSync(mine);
            if (ours.size !== theirs.size) continue;
            if (ours.ino === theirs.ino) break;
            unlinkSync(at);
            linkSync(mine, at);
            n++;
            break;
          } catch {
            // Not in that checkout, or on another volume: the next, or left as installed.
          }
        }
      }
    }
  };
  walk(root);
  return n;
}

// ---- A populated project, in Developer mode ----
let relinked = 0;
const relinking = setInterval(() => {
  relinked += relinkNative(join(WORK, 'sites')) + relinkNative(join(USER_DATA, 'tools-staging'));
}, 150);
const created = await win.evaluate(
  (dir) => window.builder.projects.create({ name: 'Lark & Light Studio', parentDir: dir, starter: 'business', sampleImages: true }),
  join(WORK, 'sites')
);
if (!created.ok) throw new Error(`project creation failed: ${created.message}`);
await win.waitForSelector('.editor');
clearInterval(relinking);
console.log(`relinked ${relinked + relinkNative(join(WORK, 'sites'))} native binaries`);
for (let attempt = 1; ; attempt++) {
  const started = await frame
    .locator('h1')
    .first()
    .waitFor({ timeout: 150000 })
    .then(
      () => true,
      () => false
    );
  if (started) break;
  if (attempt === 3) throw new Error('the preview did not start in three tries; refusing to capture');
  console.log(`relinked ${relinkNative(join(WORK, 'sites'))} native binaries`);
  await win
    .getByRole('button', { name: 'Try again' })
    .first()
    .click({ timeout: 5000 })
    .catch(() => undefined);
}
await frame.locator('html[data-so-editing]').waitFor({ state: 'attached', timeout: 60000 });
await pause(1200);
await openAppSettings(win);
const devSwitch = win.getByRole('switch', { name: 'Developer mode' });
if ((await devSwitch.getAttribute('aria-checked')) !== 'true') await devSwitch.click();
await win.keyboard.press('Escape');
await win.locator('.modal').waitFor({ state: 'detached' });
await pause(400);
const opening = await win.evaluate(async () => (await window.builder.project.snapshot()).workspaceKey);

const made = await win.evaluate(
  ([src, props]) =>
    window.builder.project.apply(
      {
        operations: [
          {
            type: 'component.createCode',
            name: 'Open studio countdown',
            description: 'Open studio countdown',
            source: src,
            properties: props
          }
        ]
      },
      { label: 'Open studio countdown' }
    ),
  [SAVED, PROPERTIES]
);
if (!made?.ok) throw new Error(`could not create the component: ${JSON.stringify(made)}`);
await pause(800);

// ---- The workspace, on the component, with Files, Preview and Checks open ----
await win.evaluate(() => window.dispatchEvent(new Event('focus')));
await win.mouse.move(4, 4);
await win.keyboard.press(`${MOD}+K`);
await win.locator('.cmdk').waitFor({ timeout: 15000 });
await win.locator('.cmdk input').fill('Code workspace');
await pause(500);
await win.keyboard.press('Enter');
await win.locator('.code-workspace .cw-files').waitFor({ timeout: 30000 });
await pause(1000);
await win.locator('.cw-files .cw-file', { hasText: 'Open studio countdown' }).first().click();
await win.locator('.code-workspace .cm-content', { hasText: 'Our winter open house' }).waitFor({ timeout: 30000 });
const pane = async (label, on) => {
  const t = win.locator(`.cw-pane-toggle[aria-label="${label}"]`).first();
  if (((await t.getAttribute('aria-pressed')) === 'true') !== on) await t.click();
  await pause(400);
};
await pane('Files', true);
await pane('Preview', true);
await pane('Checks', true);
await win.locator('.cw-preview iframe').waitFor({ timeout: 60000 });
await win.locator('.cw-preview-what', { hasText: 'Open studio countdown, on its own' }).waitFor({ timeout: 60000 });
// A Svelte check that passed on the saved files, as the main process sends it.
const now = Date.now();
const passed = {
  runId: 'design-svelte-ok',
  task: 'svelte',
  opening,
  status: 'passed',
  startedAt: now - 4200,
  endedAt: now - 1200,
  files: 30,
  exitCode: 0,
  summary: 'All 30 Svelte files compiled.',
  lines: [],
  problems: []
};
// The Checks pane is context here, not the subject: a check of its own still running may hold the one sent, so it is
// waited for, and the capture goes on without it rather than failing.
let checked = false;
for (let i = 0; i < 60 && !checked; i++) {
  await app.evaluate(({ BrowserWindow }, r) => BrowserWindow.getAllWindows()[0].webContents.send('project-check:update', r), {
    ...passed,
    startedAt: Date.now() - 4200,
    endedAt: Date.now() - 1200
  });
  checked = await win
    .locator('.cw-checks .cw-check-summary.passed')
    .first()
    .waitFor({ timeout: 1500 })
    .then(
      () => true,
      () => false
    );
}
if (!checked) {
  await win.screenshot({ path: join(OUT, '..', 'code-props-sync-checks.png') }).catch(() => undefined);
  console.log('the passed check never showed; capturing without it');
}
await pause(2500);

/** Put the component back as saved, so the next fixture starts clean. */
async function revert() {
  const button = win.locator('.modal:has(.code-workspace)').getByRole('button', { name: 'Revert', exact: true });
  if (!(await button.isVisible().catch(() => false))) return;
  await button.click();
  await win.getByRole('button', { name: /^Revert changes$/ }).click();
  await win.locator('.modal .code-chip.unsaved').waitFor({ state: 'detached', timeout: 10000 });
  await win.locator(SYNC).first().waitFor({ state: 'detached', timeout: 15000 });
  await tab('Svelte source');
  await pause(600);
}

/** The button that takes everything the code says into the properties, however the design names it. */
const fromCode = () =>
  win
    .locator(SYNC)
    .getByRole('button', { name: /^(Add \d+ and update \d+ in Properties|Update \d+ in Properties|Add \d+ to Properties)/ })
    .first();
/** The button that writes the unread Note into the code. */
const noteToCode = () =>
  win
    .locator(SYNC)
    .getByRole('button', { name: /^Add to the code, Note$|Add “Note” to code/ })
    .first();

async function fixtures(size, tag) {
  await win.setViewportSize(size);
  await pause(1200);
  // ---- One default changed in the code alone ----
  await setDoc(SINGLE);
  await settle();
  await shot(`single-source-${tag}`, [SYNC, '.modal .code-chip.unsaved']);
  await tab('Properties');
  await settle();
  await shot(`single-props-${tag}`, [SYNC, '.code-workspace .schema-row']);
  await revert();

  // ---- The mixed edit ----
  await setDoc(MIXED);
  await settle();
  await shot(`mixed-source-${tag}`, [SYNC, '.modal .code-chip.unsaved']);
  await tab('Properties');
  await settle();
  await shot(`mixed-props-${tag}`, [SYNC, '.code-workspace .schema-row']);
  // Everything taken from the code: the new props added, the code's defaults taken. Note still waits.
  await fromCode().click();
  await pause(1500);
  await shot(`mixed-partial-${tag}`, [SYNC, '.code-workspace .schema-row']);
  // Note written into the code, so nothing is left.
  if (
    await noteToCode()
      .isVisible()
      .catch(() => false)
  ) {
    await noteToCode().click();
    await pause(2500);
    // What changed, listed.
    const changed = win.locator(`${SYNC} .cps-settled-toggle`);
    if (await changed.isVisible().catch(() => false)) await changed.click();
    await shot(`mixed-done-${tag}`, ['.modal .code-chip.unsaved']);
  }
  await revert();
}

await fixtures(WIDE, 'wide');
await pane('Preview', false);
await fixtures(LAPTOP, 'laptop');

await app.close();
rmSync(WORK, { recursive: true, force: true, maxRetries: 3 });

const count = readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
console.log(`code props sync capture: ${written.length} written, ${count} PNGs in ${OUT}`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
if (count < written.length) throw new Error('fewer PNGs on disk than captures written');
