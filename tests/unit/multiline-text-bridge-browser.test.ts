/**
 * Plain text whose field keeps its lines (`multiline`, #6329) keeps its line breaks and blank lines through an inline
 * edit on the canvas: as the edit begins, as it is compared, as it is pasted into and as it is handed back. Lines the
 * text only wraps onto, and the empty line the browser keeps open for the caret, are no line breaks. A one-line
 * field's text is handed back on one line, as before. The real preview bridge runs in a real browser frame on another
 * origin, as the editor's preview is.
 */
import { existsSync } from 'node:fs';
import { chromium, type Browser, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bridge } from './bridge-script';

const browserInstalled = existsSync(chromium.executablePath());

const HOST = 'http://host.test';
const SITE = 'http://bridge.test';
const HOURS = 'Mon to Fri, 9 to 5, by appointment\nSat, 10 to 2\n\nClosed on Sundays';
// Narrow enough that the first line wraps: a wrap is not a line break.
const FRAME = `<!doctype html><html><head><style>body{margin:0;padding-top:60px;font:18px/1.4 sans-serif}
.lines{white-space:pre-line;width:150px}</style></head><body>
<main data-so-node="s" data-so-ctx="page:p">
  <p class="lines" data-so-node="m" data-so-ctx="page:p"></p>
</main><script type="module" src="/bridge.js"></script></body></html>`;

let browser: Browser;
let page: Page;
let frame: Frame;

type Message = { type: string; payload: { editId?: string; text?: string; changed?: unknown; shown?: unknown } };
const messages = () => page.evaluate<Message[]>(`window.seen`);
const post = (type: string, payload: unknown) =>
  page.evaluate(
    `document.querySelector('iframe').contentWindow.postMessage({ protocolVersion: 1, sessionId: 'so-test', type: ${JSON.stringify(type)}, payload: ${JSON.stringify(payload)} }, '*')`
  );
async function beginEdit(multiline: boolean) {
  await page.evaluate(`window.seen = []`);
  await post('beginTextEdit', {
    desc: { ctx: 'page:p', node: 'm', items: '' },
    editId: 'e-m',
    report: true,
    ...(multiline ? { multiline } : {})
  });
  await expect.poll(async () => (await messages()).some((m) => m.type === 'textEditStarted')).toBe(true);
}
const ended = async () => (await messages()).filter((m) => m.type === 'textCommit' || m.type === 'textCancel');
async function committed(): Promise<string | undefined> {
  await post('commitTextEdit', {});
  await expect.poll(async () => (await ended()).length).toBe(1);
  const [end] = await ended();
  return end.type === 'textCommit' ? end.payload.text : undefined;
}
const changes = async () => (await messages()).filter((m) => m.type === 'textEditChanged').map((m) => m.payload.changed);
async function paste(text: string) {
  await frame.evaluate((t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    document
      .querySelector('[data-so-node="m"]')!
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

describe.skipIf(!browserInstalled)('multiline text typed on the canvas keeps its lines (#6329)', () => {
  beforeAll(async () => {
    browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
    page = await browser.newPage();
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === SITE && url.pathname === '/bridge.js') return route.fulfill({ contentType: 'text/javascript', body: bridge });
      if (url.origin === SITE && url.pathname === '/frame') return route.fulfill({ contentType: 'text/html', body: FRAME });
      if (url.origin === HOST)
        return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><title>host</title><body style="margin:0"><iframe name="so-test" src="${SITE}/frame" style="border:0;width:700px;height:500px"></iframe></body>`
        });
      return route.abort();
    });
    await page.addInitScript(`if (location.origin === '${HOST}') { window.seen = []; window.addEventListener('message', (e) => {
      if (e.data && e.data.sessionId === 'so-test') window.seen.push({ type: e.data.type, payload: e.data.payload });
    }); }`);
    await page.goto(`${HOST}/`);
    frame = page.frames().find((f) => f.name() === 'so-test')!;
    await frame.waitForSelector('html[data-so-editing]', { state: 'attached' });
  }, 30000);
  beforeEach(async () => {
    await post('commitTextEdit', {});
    // The page shows the field's lines as the site renders them, wrapping the first.
    await frame.evaluate((t) => {
      document.querySelector('[data-so-node="m"]')!.textContent = t;
    }, HOURS);
    expect(await frame.evaluate(`document.querySelector('[data-so-node="m"]').getClientRects()[0].height > 18 * 1.4 * 5`)).toBe(true);
    await page.evaluate(`document.querySelector('iframe').focus()`);
  });
  afterAll(async () => {
    await browser?.close();
  });

  it('hands back one changed word with every line break and blank line kept, and no line for a wrap', async () => {
    await beginEdit(true);
    const started = (await messages()).find((m) => m.type === 'textEditStarted')!;
    expect(started.payload.shown).toBe(HOURS);
    await page.keyboard.type('!');
    await expect.poll(changes).toEqual([true]);
    expect(await committed()).toBe(`${HOURS}!`);
  });

  it('says nothing changed when typing is taken back, and hands nothing back', async () => {
    await beginEdit(true);
    await page.keyboard.type('x');
    await page.keyboard.press('Backspace');
    await expect.poll(changes).toEqual([true, false]);
    expect(await committed()).toBeUndefined();
  });

  it('starts a new line with Shift+Enter, and ends the edit with Enter', async () => {
    await beginEdit(true);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('Holidays vary');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await ended()).length).toBe(1);
    expect((await ended())[0].payload.text).toBe(`${HOURS}\nHolidays vary`);
  });

  it('hands back no line for the empty line left open at the end', async () => {
    await beginEdit(true);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(changes).toEqual([]);
    const text = await committed();
    // The page's markup changed, so it is handed back, as the text it was: the editor makes no change of it.
    expect(text === undefined || text === HOURS).toBe(true);
  });

  it('pastes plain text with its own lines, a Windows line ending included', async () => {
    await beginEdit(true);
    await page.keyboard.press('ControlOrMeta+a');
    await paste('Open late\r\nThursdays\r\n\r\nCall first');
    // One step of the text's undo, as typing is.
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => frame.evaluate(`document.querySelector('[data-so-node="m"]').innerText`)).toBe(HOURS);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    expect(await committed()).toBe('Open late\nThursdays\n\nCall first');
  });

  it('hands a one-line field’s text back on one line, as before', async () => {
    await beginEdit(false);
    await page.keyboard.type('!');
    expect(await committed()).toBe(`${HOURS.replace(/\s+/g, ' ')}!`);
    await beginEdit(false);
    await page.keyboard.press('ControlOrMeta+a');
    await paste('Open late\nThursdays');
    expect(await committed()).toBe('Open late Thursdays');
  });
});
