// Design capture for Before you publish in the Publish dialog (#5946): a site in three languages whose signup and
// contact forms visitors can't send on every language version and whose starter contact details are still on the
// pages, then the same site down to one warning, then with nothing left that stands between visitors and the author,
// each in Publish to web and Export files. Opt-in only, never part of `npm run test:e2e`:
//
//   npm run build && DESIGN_CAPTURE=1 [DESIGN_CAPTURE_DIR=/abs/out] node tests/e2e/design/publish-checks.mjs
//
// Drives the real (built) app and writes `{state}--{theme}.png`, cropped to the dialog. Every capture checks its state
// on screen after it settles and throws rather than writing a wrong image.
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MOD, createProject, eventually, launch, openPublishChecks, scratch } from '../harness.mjs';

if (process.env.DESIGN_CAPTURE !== '1') {
  console.log('before you publish capture: set DESIGN_CAPTURE=1 to run');
  process.exit(0);
}
const OUT = process.env.DESIGN_CAPTURE_DIR ?? join(realpathSync(tmpdir()), 'so-design-capture', 'publish-checks');
mkdirSync(OUT, { recursive: true });
const BOTH = ['light', 'dark'];
const LIGHT = ['light'];
const VIEW = { width: 1440, height: 900 };
/** Where a connected form sends: never reached, since nothing is published. */
const ENDPOINT = 'https://forms.harbour-lane.test/f/journal';

const { WORK, cleanup } = scratch('design-publish-checks');
const { app, win, errors } = await launch(WORK, {}, { viewport: VIEW });
await win.evaluate(() => window.builder.app.setSettings({ appearance: 'system' }));
const pause = (ms) => win.waitForTimeout(ms);
const written = [];
const dialog = win.getByRole('dialog', { name: 'Publish your website' });
const checks = dialog.getByTestId('publish-checks');

/** The dialog with a margin of the window around it, so its edge and shadow read. */
async function modalClip() {
  const box = await win.locator('.modal').boundingBox();
  const size = win.viewportSize();
  const x = Math.max(0, Math.floor(box.x - 16));
  const y = Math.max(0, Math.floor(box.y - 16));
  return {
    x,
    y,
    width: Math.min(size.width - x, Math.ceil(box.width + 32)),
    height: Math.min(size.height - y, Math.ceil(box.height + 32))
  };
}

/**
 * Capture a state; `check` must be visible at the moment of capture, in each theme. `at` scrolls the dialog's body so
 * that element sits at its top (a state below the first screen); `bottom` scrolls the body to its end.
 */
async function shot(state, check, themes = BOTH, { at, bottom = false } = {}) {
  if (at)
    await win
      .locator(at)
      .first()
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
  if (bottom) await win.locator('.modal-body').evaluate((el) => (el.scrollTop = el.scrollHeight));
  for (const theme of themes) {
    await win.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await win.mouse.move(4, 4);
    await pause(300);
    const visible = await win
      .locator(check)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) throw new Error(`state "${state}" (${theme}) did not render "${check}"; refusing to write`);
    const path = join(OUT, `${state}--${theme}.png`);
    await win.screenshot({ path, clip: await modalClip() });
    written.push(path);
    console.log('wrote', path);
  }
  await win.emulateMedia({ colorScheme: 'light' });
}

async function openDialog(tab) {
  await win.keyboard.press(`${MOD}+e`);
  await dialog.waitFor();
  await dialog.getByRole('tab', { name: tab }).click();
  await pause(500);
}
async function closeDialog() {
  await win.locator('.modal-foot').getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
}
const toTop = () => win.locator('.modal-body').evaluate((el) => (el.scrollTop = 0));
const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
async function apply(operations, label) {
  const r = await win.evaluate(([operations, label]) => window.builder.project.apply({ operations }, { label }), [operations, label]);
  if (!r?.ok) throw new Error(`${label}: ${JSON.stringify(r?.error)}`);
  return r;
}
/** Every placed form, by page, with the property that connects it. */
async function placedForms() {
  const s = (await snapshot()).state;
  const found = [];
  for (const page of Object.values(s.pages))
    for (const n of Object.values(page.nodes ?? {}))
      // Placed components name their definition, which names the catalogue component.
      if (n.kind === 'instance' && ['contact.form', 'block.signup'].includes(s.components[n.definitionId]?.componentId))
        found.push({ pageId: page.id, title: page.title, nodeId: n.id, def: s.components[n.definitionId].componentId });
  return found;
}

try {
  // ---- The site: the business starter in English, French and German, a signup form on each Home ----
  await createProject(win, { name: 'Harbour Lane Journal', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: true });
  let state = (await snapshot()).state;
  const byRoute = (s, route) => Object.values(s.pages).find((p) => p.route === route);
  const home = byRoute(state, '/');
  const contact = byRoute(state, '/contact/');
  if (!home || !contact) throw new Error('the business starter has no Home or Contact page');
  // A signup form on Home and a contact form on Contact, neither connected to a form service yet.
  await apply(
    [
      { type: 'node.insert', owner: { kind: 'page', id: home.id }, componentId: 'block.signup', props: { endpoint: '' } },
      { type: 'node.insert', owner: { kind: 'page', id: contact.id }, componentId: 'contact.form', props: { endpoint: '' } }
    ],
    'Add forms'
  );
  for (const [language, titles] of [
    ['fr', { [home.id]: 'Accueil', [contact.id]: 'Nous contacter' }],
    ['de', { [home.id]: 'Startseite', [contact.id]: 'Kontakt' }]
  ])
    for (const pageId of [home.id, contact.id])
      await apply([{ type: 'page.duplicate', pageId, title: titles[pageId], translation: { language } }], `Translate ${titles[pageId]}`);
  await pause(800);
  const forms = await placedForms();
  console.log(
    'forms',
    forms.map((f) => `${f.title}:${f.def}`)
  );
  if (forms.length < 6) throw new Error(`expected six forms across three languages, found ${forms.length}`);

  // ---- Large case, Publish to web ----
  await openDialog('Publish to web');
  await checks.waitFor();
  await shot('large-web-closed', '.modal [data-testid="publish-checks"]', BOTH, { at: '.modal [data-testid="publish-checks"]' });
  await openPublishChecks(dialog);
  await shot('large-web-open', '.modal #publish-checks-body', BOTH, { at: '.modal [data-testid="publish-checks"]' });
  await shot('large-web-contacts', '.modal [data-testid="export-sample-contacts"]', LIGHT, {
    at: '.modal [data-testid="export-sample-contacts"]'
  });
  await shot('large-web-end', '.modal #publish-checks-body', LIGHT, { bottom: true });
  // The sample email opened to show where it appears.
  const email = dialog.getByTestId('export-sample-email');
  await email
    .getByRole('button', { name: /Where it appears|places/ })
    .first()
    .click();
  await shot('large-email-places', '.modal [data-testid="export-sample-email"]', BOTH, {
    at: '.modal [data-testid="export-sample-email"]'
  });
  await closeDialog();

  // ---- Large case, Export files ----
  await openDialog('Export files');
  await openPublishChecks(dialog);
  await shot('large-files-open', '.modal #publish-checks-body', LIGHT, { at: '.modal [data-testid="publish-checks"]' });
  await shot('large-files-end', '.modal #publish-checks-body', LIGHT, { bottom: true });
  await toTop();
  await closeDialog();

  // ---- One warning: every form but one connected, the starter's contact details kept on purpose ----
  // In one step, as connecting the forms one by one would mark each page's other language versions for review.
  const connect = (f) => ({
    type: 'instance.setProp',
    owner: { kind: 'page', id: f.pageId },
    nodeId: f.nodeId,
    prop: 'endpoint',
    value: ENDPOINT
  });
  const upToDate = (pageId) => ({ type: 'page.update', pageId, translationUpToDate: true });
  await apply([...forms.slice(1).map(connect), upToDate(forms[0].pageId)], 'Connect five forms');
  await openDialog('Publish to web');
  await openPublishChecks(dialog);
  // Each starter detail kept, from the dialog, as an author would.
  for (let i = 0; i < 3; i++) {
    const keep = dialog.locator('.export-review-keep, [data-testid="export-sample-keep"]').first();
    if (!(await keep.count())) break;
    await keep.click();
    await pause(400);
  }
  await eventually(async () => {
    if (await dialog.getByTestId('export-sample-email').count()) throw new Error('the email is still listed');
  });
  await toTop();
  // Folded first, as it opens, then open.
  await checks.getByRole('button').first().click();
  await shot('one-web-closed', '.modal [data-testid="publish-checks"]', LIGHT, { at: '.modal [data-testid="publish-checks"]' });
  await openPublishChecks(dialog);
  await shot('one-web-open', '.modal #publish-checks-body', BOTH, { at: '.modal [data-testid="publish-checks"]' });
  await closeDialog();
  await openDialog('Export files');
  await openPublishChecks(dialog);
  await shot('one-files-open', '.modal #publish-checks-body', LIGHT, { at: '.modal [data-testid="publish-checks"]' });
  await closeDialog();

  // ---- Nothing between visitors and the author: the last form connected ----
  const last = forms[0];
  await apply(
    [connect(last), ...forms.filter((f) => f.def === last.def && f !== last).map((f) => upToDate(f.pageId))],
    `Connect ${last.title}`
  );
  await openDialog('Publish to web');
  await shot('clean-web-closed', '.modal [data-testid="publish-checks"]', LIGHT, { at: '.modal [data-testid="publish-checks"]' });
  await openPublishChecks(dialog);
  await shot('clean-web-open', '.modal #publish-checks-body', LIGHT, { at: '.modal [data-testid="publish-checks"]' });
  await closeDialog();
  await openDialog('Export files');
  await openPublishChecks(dialog);
  await shot('clean-files-open', '.modal #publish-checks-body', LIGHT, { at: '.modal [data-testid="publish-checks"]' });
  await closeDialog();

  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
  const pngs = readdirSync(OUT).filter((f) => f.endsWith('.png'));
  console.log(`done: ${written.length} captures written, ${pngs.length} PNGs in ${OUT}`);
} finally {
  await app.close().catch(() => undefined);
  cleanup();
}
