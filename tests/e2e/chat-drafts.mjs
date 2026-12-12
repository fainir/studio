// Unsent AI messages stay with the conversation and the project they were written in (issue #11): a new
// conversation starts with an empty composer and its starters, returning to a thread restores its draft, and
// creating, opening or closing to another project never carries one client's text into another's chat.
// Conversations are seeded through the project's own chat storage. Sends are captured in the main process.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clickPreview, createProject, eventually, launch, scratch, step } from './harness.mjs';

const { WORK, cleanup } = scratch('chat-drafts');
const sites = join(WORK, 'sites');
let { app, win, errors } = await launch(WORK);
const allErrors = [];

await win.evaluate(() => window.builder.ai.setKey('openai', 'sk-e2e-placeholder-never-sent'));
await win.reload();
await win.waitForSelector('.welcome');

const message = () => win.getByRole('textbox', { name: 'Message' });
const suggestions = () => win.getByRole('group', { name: 'Choose one to fill the message box' });
const sendButton = () => win.locator('.send-btn');
const chatTitle = () => win.locator('.chat-title');
const newChat = () => win.getByRole('button', { name: 'New conversation', exact: true });
const modeButton = () => win.getByRole('button', { name: /^What your next message does/ });
const setMode = async (mode) => {
  await modeButton().click();
  await win.getByRole('menuitemradio', { name: new RegExp(`^${mode}`) }).click();
};
const modeIs = async (mode) =>
  assert.equal(
    await modeButton().getAttribute('aria-label'),
    `What your next message does: ${mode === 'Ask' ? 'Ask, a read-only question' : 'Edit'}`
  );
const scopeChip = () => win.locator('.composer .scope-chip');
const setScope = async (name) => {
  await scopeChip().click();
  await win.getByRole('menuitemradio', { name }).click();
};
const openAiTab = async () => {
  if ((await win.locator('.rail-right [data-rail="ai"]').getAttribute('aria-pressed')) !== 'true')
    await win.locator('.rail-right [data-rail="ai"]').click();
  await message().waitFor();
};
const composerIs = (text) => eventually(async () => assert.equal(await message().inputValue(), text));
const type = async (text) => {
  await message().click();
  await message().fill(text);
  await composerIs(text);
};
/** Pick a conversation, or a draft not sent yet, in the conversation switcher. */
const switcher = () => win.getByRole('dialog', { name: 'Conversations and branches' });
const entries = () => switcher().locator('[role="treeitem"], [data-unsent-draft]');
const pick = async (name) => {
  await win.getByRole('button', { name: /^Conversations and branches/ }).click();
  await entries().filter({ hasText: name }).click();
};
const workspace = (dir) => {
  const f = join(dir, '.siteorigin', 'workspace.json');
  return existsSync(f) ? readFileSync(f, 'utf8') : '';
};
const openProject = async (dir) => {
  const r = await win.evaluate((d) => window.builder.projects.open(d), dir);
  assert.equal(r.ok, true, `the project opens: ${r.message ?? ''}`);
  await win.waitForSelector('.editor');
  // Let the preview finish loading, so switching away does not cut a page load short.
  await win.frameLocator('.frame-box iframe').locator('html[data-so-editing]').waitFor({ state: 'attached', timeout: 90000 });
  await openAiTab();
};

step('a project with two earlier conversations');
await createProject(win, { name: 'Kloof Light Studio', parentDir: sites, starter: 'blank', sampleImages: false });
const kloof = (await win.evaluate(() => window.builder.project.snapshot())).dir;
await win.evaluate(() => window.builder.projects.close());
await win.waitForSelector('.welcome');
const t = (min) => new Date(Date.UTC(2026, 10, 20, 9, min)).toISOString();
const conversation = (id, title, min) => ({
  id,
  title,
  createdAt: t(min),
  messages: [
    { id: `m_u${min}`, role: 'user', text: title, time: t(min), runId: `r_${min}` },
    {
      id: `m_a${min}`,
      role: 'assistant',
      text: 'Done.',
      time: t(min + 1),
      runId: `r_${min}`,
      result: { status: 'completed', summary: 'Done.', changes: [], validation: [], canUndo: false }
    }
  ]
});
const chatDir = join(kloof, '.siteorigin', 'sessions', 'chat');
mkdirSync(chatDir, { recursive: true });
writeFileSync(join(chatDir, 'c_home.json'), JSON.stringify(conversation('c_home', 'Add a photo to the home page', 30)));
writeFileSync(join(chatDir, 'c_older.json'), JSON.stringify(conversation('c_older', 'Make the brand colour navy', 10)));
await openProject(kloof);
await eventually(async () => assert.equal(await chatTitle().textContent(), 'Add a photo to the home page'));

step('a new conversation starts empty, with its starters');
await setScope(/^This page/);
await type('Add another photo here');
await win.getByRole('button', { name: 'New conversation', exact: true }).click();
await eventually(async () => assert.equal(await chatTitle().textContent(), 'New conversation'));
await composerIs('');
await suggestions().waitFor();
assert.equal(await sendButton().isDisabled(), true, 'nothing to send in the new conversation');
// A starter fills this conversation's composer, and steps aside once there is text.
const starter = (await suggestions().locator('.suggestion-text').first().textContent()).trim();
await suggestions().locator('.suggestion').first().click();
await composerIs(starter);
assert.equal(await sendButton().isDisabled(), false, 'the starter can be sent');
assert.equal(await suggestions().count(), 0, 'starters step aside once the composer has text');
await message().fill('');
await suggestions().waitFor();

step('returning to a thread restores its own draft, across earlier threads');
await pick('Add a photo to the home page');
await composerIs('Add another photo here');
await pick('Make the brand colour navy');
await composerIs('');
await setScope(/^Whole site/);
await type('Use navy for the buttons too');
await pick('Add a photo to the home page');
await composerIs('Add another photo here');
assert.doesNotMatch(await scopeChip().getAttribute('aria-label'), /Whole site/, 'a different chat cannot widen a page draft');
await pick('Make the brand colour navy');
await composerIs('Use navy for the buttons too');
assert.match(await scopeChip().getAttribute('aria-label'), /Whole site/, 'the author’s choice stays with the draft on this page');

step('a draft left in a new conversation can be picked up again');
await newChat().click();
await composerIs('');
assert.equal(await newChat().isDisabled(), true, 'a blank chat already has an empty composer');
await type('Write a calmer About page');
await setMode('Ask');
assert.equal(await newChat().isEnabled(), true, 'start a second message without losing the first');
await newChat().click();
await composerIs('');
await eventually(async () => assert.ok(await message().evaluate((el) => el === document.activeElement)));
await win.getByRole('button', { name: 'Rename conversation', exact: true }).click();
const name = win.getByRole('textbox', { name: 'Conversation name' });
await name.fill('Planning');
await name.press('Enter');
await eventually(async () => assert.equal(await chatTitle().textContent(), 'Planning'));
assert.equal(await newChat().isEnabled(), true, 'an explicitly named conversation stays in the list');
await setMode('Edit');
await type('My private draft for the header');
await win.getByRole('button', { name: /^Conversations and branches/ }).click();
await switcher().getByRole('button', { name: 'New conversation', exact: true }).click();
await composerIs('');
await win.getByRole('button', { name: /^Conversations and branches/ }).click();
const planning = switcher().getByRole('treeitem', { name: /Planning/ });
await planning.getByText('Draft', { exact: true }).waitFor();
await planning.click();
await composerIs('My private draft for the header');
assert.equal(await chatTitle().textContent(), 'Planning');
await message().fill('');
await pick('Add a photo to the home page');
await composerIs('Add another photo here');
await pick('Write a calmer About page');
await eventually(async () => assert.equal(await chatTitle().textContent(), 'New conversation'));
await composerIs('Write a calmer About page');
await modeIs('Ask');
// Picked up, it is the open conversation's draft, no longer one waiting in the list.
await win.getByRole('button', { name: /^Conversations and branches/ }).click();
await entries().filter({ hasText: 'Add a photo to the home page' }).waitFor();
assert.equal(await switcher().locator('[data-unsent-draft]').count(), 0);
await win.keyboard.press('Escape');
await switcher().waitFor({ state: 'detached' });
await pick('Make the brand colour navy');
await composerIs('Use navy for the buttons too');
await modeIs('Edit');

step('creating another site starts its chat empty');
await createProject(win, { name: '灯台', parentDir: sites, starter: 'blank', sampleImages: false });
const lighthouse = (await win.evaluate(() => window.builder.project.snapshot())).dir;
assert.notEqual(lighthouse, kloof);
await openAiTab();
await eventually(async () => assert.equal(await chatTitle().textContent(), 'New conversation'));
await composerIs('');
await suggestions().waitFor();
assert.equal(await sendButton().isDisabled(), true, 'Send is not enabled with the other client’s text');

step('starters name the pages this site has, whatever they are called (#54)');
const starterTexts = async () => (await suggestions().locator('.suggestion-text').allTextContents()).map((x) => x.trim());
const create = (page, about) => `Create a new ${page} page with ${about}, and link it from the header menu`;
const contactAbout = 'a short note, how to get in touch and a simple way to send a message';
// A one-page site: its own page (Blank's Home starts with nothing on it), the page it is missing, and one thing that needs no page.
assert.deepEqual(await starterTexts(), [
  'Start the “Home” page with the copy I paste below',
  create('Contact', contactAbout),
  'Make the brand color a deep navy blue across the whole site'
]);
await win.evaluate(() =>
  window.builder.project.apply(
    { operations: [{ type: 'page.create', title: 'お問い合わせ', layoutId: 'intro', addToNavigation: true }] },
    { label: 'Add page' }
  )
);
await win.locator('.toolbar-page').click();
await win.getByRole('menuitemradio', { name: /^お問い合わせ/ }).click();
await eventually(async () =>
  assert.match(await win.locator('.toolbar .toolbar-page').innerText(), /お問い合わせ/, 'the second page is open')
);
// The open page comes first, Home is labelled as another page, and お問い合わせ is the contact page, so About is the page offered.
const forSecond = [
  'Build out the mostly empty “お問い合わせ” page with the copy I paste below',
  'On another page, “Home”: add an introduction and the sections it needs',
  create('About', 'who is behind the site, what it stands for and a call to action')
];
await eventually(async () => assert.deepEqual(await starterTexts(), forSecond));
// Renaming the open page renames its starters.
await win.evaluate(
  (id) => window.builder.project.apply({ operations: [{ type: 'page.update', pageId: id, title: 'Say hello' }] }, { label: 'Rename page' }),
  (await win.evaluate(() => window.builder.project.snapshot())).state.site.pageOrder[1]
);
await eventually(async () =>
  assert.deepEqual(await starterTexts(), [forSecond[0].replace('お問い合わせ', 'Say hello'), ...forSecond.slice(1)])
);
// A starter about another page widens what the AI may change for its own draft, and clearing the draft gives the
// page scope back.
const scopeBefore = await scopeChip().getAttribute('aria-label');
assert.match(scopeBefore, /^What the AI may change: (?!Whole site)/, 'the page scope comes first');
await suggestions().locator('.suggestion', { hasText: 'On another page' }).click();
await composerIs(forSecond[1]);
await eventually(async () => assert.match(await scopeChip().getAttribute('aria-label'), /^What the AI may change: Whole site/));
await message().fill('');
await suggestions().waitFor();
await eventually(async () => assert.equal(await scopeChip().getAttribute('aria-label'), scopeBefore));
await type('Lantern light');
await win.evaluate(() => window.builder.projects.close());
await win.waitForSelector('.welcome');
assert.doesNotMatch(workspace(lighthouse), /Add another photo|calmer About|navy/, 'no Kloof text in 灯台’s workspace');
assert.match(workspace(lighthouse), /Lantern light/, '灯台 keeps its own draft');

step('opening the original project restores its thread and draft');
await openProject(kloof);
// The older thread that was open comes back, not just the newest one.
await eventually(async () => assert.equal(await chatTitle().textContent(), 'Make the brand colour navy'));
await composerIs('Use navy for the buttons too');
assert.doesNotMatch(workspace(kloof), /Lantern light/, 'no 灯台 text in Kloof’s workspace');

step('Open project straight from another project, and back');
await openProject(lighthouse);
await composerIs('Lantern light');
await openProject(kloof);
await composerIs('Use navy for the buttons too');

step('a draft in a new conversation survives a restart');
await win.getByRole('button', { name: 'New conversation', exact: true }).click();
await composerIs('');
await type('Rewrite the hero after the restart');
// Where an unsent message goes matters too. Give it a model different from the default.
await win.locator('.composer-model').click();
await win.getByRole('menuitemradio', { name: /^GPT-6 Luna,/ }).click();
const recipient = () => win.locator('.composer-model').getAttribute('aria-label');
await eventually(async () => assert.match(await recipient(), /GPT-6 Luna/));
await app.close();
allErrors.push(...errors);
({ app, win, errors } = await launch(WORK));
await openProject(kloof);
await eventually(async () => assert.equal(await chatTitle().textContent(), 'New conversation'));
await composerIs('Rewrite the hero after the restart');
await eventually(async () => assert.match(await recipient(), /GPT-6 Luna/));
// The latest saved conversation is named but has no requests. A fresh draft never takes its name.
await pick('Planning');
await composerIs('');
assert.equal(await chatTitle().textContent(), 'Planning');
assert.doesNotMatch(await recipient(), /GPT-6 Luna/);
await pick('Rewrite the hero after the restart');
await composerIs('Rewrite the hero after the restart');
assert.match(await recipient(), /GPT-6 Luna/);
await modeIs('Edit');
await pick('Write a calmer About page');
await composerIs('Write a calmer About page');
await modeIs('Ask');
// The earlier threads keep theirs.
await pick('Make the brand colour navy');
await composerIs('Use navy for the buttons too');
await modeIs('Edit');
await pick('Add a photo to the home page');
await composerIs('Add another photo here');
assert.doesNotMatch(
  await scopeChip().getAttribute('aria-label'),
  /Whole site/,
  'a page draft stays narrow on reopening an untouched starter'
);

step('an unfinished request offers Continue, sent with its own context and leaving the draft alone (#88)');
// Sends are captured in the main process, so nothing reaches a provider.
await app.evaluate(({ ipcMain }) => {
  globalThis.__sent = [];
  ipcMain.removeHandler('ai:send');
  ipcMain.handle('ai:send', (_e, text, ctx, conversationId) => {
    globalThis.__sent.push({ text, ctx, conversationId });
    return { ok: true, runId: 'run_captured' };
  });
  ipcMain.removeHandler('ai:tryVariations');
  ipcMain.handle('ai:tryVariations', (_e, text, ctx, count) => {
    globalThis.__sent.push({ text, ctx, count });
    return { ok: true };
  });
});
const homeId = (await win.evaluate(() => window.builder.project.snapshot())).state.site.homePageId;
const missing = 'The page Reader requests (/reader-requests/) was not created.';
const ask = 'Add Staff picks and Reader requests pages';
const originalCtx = { pageId: homeId, pageTitle: 'Home', selection: null, selectionLabel: null, viewport: 390 };
const unfinished = (id, title, min, context, status = 'partial') => ({
  id,
  title,
  createdAt: t(min),
  messages: [
    { id: `m_u${min}`, role: 'user', text: title, time: t(min), runId: `r_${min}`, context },
    {
      id: `m_a${min}`,
      role: 'assistant',
      text: '',
      time: t(min + 1),
      runId: `r_${min}`,
      result: {
        status,
        summary: `This request is not finished yet. ${missing}`,
        changes: [],
        validation: [missing],
        checks: [{ status: 'issue', text: missing }],
        canUndo: false,
        incomplete: true,
        unfinished: [{ title: 'Reader requests', route: '/reader-requests/' }]
      }
    }
  ]
});
writeFileSync(join(chatDir, 'c_unfinished.json'), JSON.stringify(unfinished('c_unfinished', ask, 40, originalCtx)));
// A request about a page that has since been deleted.
const gone = 'Finish the testimonials on the Events page';
writeFileSync(
  join(chatDir, 'c_gone.json'),
  JSON.stringify(unfinished('c_gone', gone, 50, { ...originalCtx, pageId: 'pg_deleted0', pageTitle: 'Events' }, 'no-changes'))
);
const continueButton = () => win.locator('.result-card').getByRole('button', { name: 'Continue' });
assert.equal(await continueButton().count(), 0, 'a finished request offers no Continue');
await pick(ask);
await eventually(async () => assert.equal(await chatTitle().textContent(), ask));
await win.locator('.result-card .result-title', { hasText: 'Partly done' }).waitFor();
// A draft that happens to read "Continue" is still the user's own: the button never clears it.
await type('Continue');
await continueButton().click();
const sent = await eventually(async () => {
  const s = await app.evaluate(() => globalThis.__sent);
  assert.equal(s.length, 1, 'one continuation is sent');
  return s;
});
assert.deepEqual(
  sent[0],
  { text: 'Continue', ctx: originalCtx, conversationId: 'c_unfinished' },
  'sent with the original request’s page and width, to its own conversation'
);
await composerIs('Continue');
await message().fill('');

step('Continue never guesses a page that has gone: the user picks where to carry on');
await pick(gone);
await win.locator('.result-card .result-title', { hasText: 'Not finished' }).waitFor();
await continueButton().click();
await composerIs('Continue');
await win.locator('.toast', { hasText: 'Events is no longer in the site' }).waitFor();
assert.equal((await app.evaluate(() => globalThis.__sent)).length, 1, 'nothing is sent for a page that has gone');
await message().fill('');

step('a token chip swaps through its popover, and one Undo puts the previous token back (#4544)');
const chips = () => win.locator('.composer-marks mark');
await message().click();
await message().pressSequentially('Make the buttons @Accen');
await win
  .getByRole('listbox', { name: /design token/ })
  .getByRole('option', { name: /^Accent/ })
  .click();
await composerIs('Make the buttons @Accent ');
await eventually(async () => assert.deepEqual(await chips().allInnerTexts(), ['@Accent']));
// A click on the chip opens its group's tokens, the current one checked; Foundation's fifteen colours come with a search.
const box = await chips().first().boundingBox();
await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
const tokensPopover = win.getByRole('dialog', { name: 'Color tokens' });
await tokensPopover.waitFor();
assert.match(await tokensPopover.getByRole('option', { selected: true }).innerText(), /^Accent/);
await tokensPopover.getByRole('combobox').pressSequentially('muted');
await tokensPopover.getByRole('option', { name: /^Muted text/ }).click();
await composerIs('Make the buttons @Muted text ');
assert.equal(await tokensPopover.count(), 0, 'the popover closes on a pick');
await eventually(async () => assert.deepEqual(await chips().allInnerTexts(), ['@Muted text']));
assert.equal(await message().evaluate((el) => el === document.activeElement), true, 'focus is back in the message');
// One Undo, from the keys, is the whole swap: the previous token comes back as a chip.
await win.keyboard.press('ControlOrMeta+z');
await composerIs('Make the buttons @Accent ');
await eventually(async () => assert.deepEqual(await chips().allInnerTexts(), ['@Accent']));
// The swap is still a mention: Send carries the restored token's ID.
await sendButton().click();
await eventually(async () => {
  const s = await app.evaluate(() => globalThis.__sent);
  assert.equal(s.length, 2, 'the message is sent');
  assert.deepEqual(s[1].ctx.mentions, [{ kind: 'token', tokenId: 'color.accent', label: 'Accent' }]);
});

step('a heading draft cannot be sent to a shared header selected in another chat');
await createProject(win, { name: 'Harbour House', parentDir: sites, starter: 'business', sampleImages: false });
await openAiTab();
const frame = win.frameLocator('.frame-box iframe');
const heading = frame.locator('main h1').first();
await heading.waitFor();
await win.getByRole('button', { name: 'Rename conversation', exact: true }).click();
const rename = win.getByRole('textbox', { name: 'Conversation name' });
await rename.fill('Introduction');
await rename.press('Enter');
await eventually(async () => assert.equal(await chatTitle().textContent(), 'Introduction'));
for (let i = 0; i < 4 && !/heading/i.test(await scopeChip().innerText()); i++) {
  await clickPreview(win, heading);
  await win.waitForTimeout(300);
}
assert.match(await scopeChip().innerText(), /heading/i);
const headingDraft = 'Make this heading shorter';
await type(headingDraft);
await newChat().click();
await composerIs('');
await clickPreview(win, frame.locator('header a:visible').first());
await eventually(async () => assert.match(await scopeChip().innerText(), /across pages/));
await pick('Introduction');
await composerIs(headingDraft);
const changedTarget = win.getByRole('group', { name: 'Choose where to apply this draft' });
await changedTarget.waitFor();
assert.match(await changedTarget.innerText(), /Heading.*Header across pages/);
const harbour = (await win.evaluate(() => window.builder.project.snapshot())).dir;
await eventually(async () => {
  const saved = JSON.parse(workspace(harbour));
  const kept = saved.chatDraftSettings[saved.chatConversation];
  assert.equal(kept.target.selection.partId, 'heading', 'the draft still belongs to the original selection');
});
assert.equal(await sendButton().isDisabled(), true);
assert.equal(await win.getByRole('button', { name: 'Try variations of this request' }).isDisabled(), true);
await message().press('Enter');
await eventually(async () => assert.equal(await changedTarget.evaluate((el) => el === document.activeElement), true));
assert.equal(await app.evaluate(() => globalThis.__sent.length), 2);
await changedTarget.getByRole('button', { name: 'Restore original target' }).click();
await changedTarget.waitFor({ state: 'detached' });
await eventually(async () => assert.match(await scopeChip().innerText(), /heading/i));
await composerIs(headingDraft);
assert.equal(await sendButton().isDisabled(), false);
await message().press('Enter');
await eventually(async () => {
  const sent = await app.evaluate(() => globalThis.__sent);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].ctx.scope, 'selection');
  assert.equal(sent[2].ctx.selection.partId, 'heading');
  assert.equal(sent[2].ctx.selection.owner.kind, 'page');
});

step('Try variations in the Inspector cannot send a question as two edits without a choice');
await composerIs('');
await setMode('Ask');
const question = 'Can I change this heading just on the home page?';
await type(question);
const inspectVariations = async () => {
  await win.locator('.rail-right [data-rail="ai"]').click();
  const inspector = win.getByRole('button', { name: 'Inspector', exact: true });
  if ((await inspector.getAttribute('aria-pressed')) !== 'true') await inspector.click();
  await win.getByRole('button', { name: 'Try variations of Heading…', exact: true }).click();
  await composerIs(question);
};
await inspectVariations();
const review = win.getByRole('group', { name: 'Review this question before editing' });
await review.waitFor({ timeout: 4000 });
assert.match(await review.innerText(), /Heading/);
assert.equal(await sendButton().isDisabled(), true);
await message().press('Enter');
await eventually(async () => assert.equal(await review.evaluate((el) => el === document.activeElement), true));
await review.getByRole('button', { name: 'Keep in Ask' }).click();
await modeIs('Ask');
await composerIs(question);
await inspectVariations();
await review.getByRole('button', { name: 'Use for edit' }).click();
await modeIs('Edit');
await review.waitFor({ state: 'detached' });
assert.match(await win.locator('.composer').innerText(), /2 AI requests/);
await win.getByRole('button', { name: 'Cancel variations', exact: true }).click();
await composerIs(question);
await win.getByRole('button', { name: 'Send', exact: true }).waitFor();
assert.equal(await app.evaluate(() => globalThis.__sent.length), 3);

step('Try variations from the canvas names the two requests and uses the chosen heading');
const variants = 'Make this heading more inviting';
await type(variants);
await clickPreview(win, heading, { button: 'right' });
await win.getByRole('menuitem', { name: 'Try variations…', exact: true }).click();
await composerIs(variants);
await win.getByRole('button', { name: 'Try 2 variations', exact: true }).waitFor();
assert.match(await win.locator('.composer').innerText(), /2 AI requests for 2 variations/);
await message().press('Enter');
await eventually(async () => {
  const sent = await app.evaluate(() => globalThis.__sent);
  assert.equal(sent.length, 4);
  assert.equal(sent[3].count, 2);
  assert.equal(sent[3].text, variants);
  assert.equal(sent[3].ctx.scope, 'selection');
  assert.equal(sent[3].ctx.selection.partId, 'heading');
});

await app.close();
allErrors.push(...errors);
assert.deepEqual(allErrors, [], 'no uncaught errors in the editor');
cleanup();
console.log('\nchat-drafts: passed');
