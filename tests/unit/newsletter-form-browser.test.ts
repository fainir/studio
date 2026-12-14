/**
 * A newsletter provider's own embedded sign-up form on the published website (#5775), in a real headless Chromium:
 * NewsletterForm.svelte as the generator writes it, its runtime and words stood in for. The provider's form loads only
 * once the visitor presses Show and, on a site that asks for consent, only after their yes; a withdrawn yes takes the
 * form away and forgets the press. The provider's site is held, so the test sees each request the page makes to it.
 */
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { compile } from 'svelte/compiler';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { NEWSLETTER_FORM_FILE } from '@shared/form-contract';
import { CONSENT_CHOICE_ATTR, CONSENT_PURPOSE_ATTRS } from '@shared/integrations';
import { builtInVisitorText } from '@shared/visitor-text';
import { newsletterFormSvelte } from '@generator/newsletter';
import { CONSENT_CHOICE_EVENT } from '@generator/turnstile';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'https://signup.test';
const PROVIDER = 'https://embeds.frame.example';
const DESTINATION = {
  provider: 'frame',
  label: 'Frame',
  mode: 'provider-form',
  form: { kind: 'embed', url: `${PROVIDER}/f/1` },
  confirmsDelivery: false
};
const words = builtInVisitorText('en') as Record<string, string>;

async function bundle(asks: boolean): Promise<string> {
  const modules: Record<string, string> = {
    '\0entry': `import { flushSync, mount } from 'svelte'; import Form from '\0form';
mount(Form, { target: document.getElementById('form'), props: window.PROPS });
flushSync();`,
    '\0form': compile(newsletterFormSvelte(false), { filename: NEWSLETTER_FORM_FILE, generate: 'client', css: 'injected', runes: true }).js
      .code,
    './newsletter.js': `export const NEWSLETTER_ASKS = ${asks};`,
    './visitor-text.js': `export const fill = (t, o) => t.replace(/\\{(\\w+)\\}/g, (_, k) => o[k] ?? '');
export const visitorText = () => () => (${JSON.stringify(words)});`
  };
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [{ name: 'newsletter-form', resolveId: (id) => (id in modules ? id : null), load: (id) => modules[id] ?? null }],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The form did not bundle');
  return chunk.code;
}

describe.skipIf(!browserInstalled)('a newsletter provider’s embedded form on the published website', { timeout: 30_000 }, () => {
  let browser: Browser;
  let context: BrowserContext;
  let tab: Page;
  let scripts: Record<'asks' | 'free', string>;
  /** What the page asked the provider's site for. */
  let asked: string[];
  let errors: string[];

  beforeAll(async () => {
    const [asks, free, launched] = await Promise.allSettled([bundle(true), bundle(false), chromium.launch({ headless: true })]);
    if (launched.status === 'fulfilled') browser = launched.value;
    for (const r of [asks, free, launched]) if (r.status === 'rejected') throw r.reason;
    scripts = { asks: (asks as PromiseFulfilledResult<string>).value, free: (free as PromiseFulfilledResult<string>).value };
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  async function open(props: Record<string, unknown>, asks = false) {
    [asked, errors] = [[], []];
    context = await browser.newContext();
    context.setDefaultTimeout(5_000);
    tab = await context.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await context.route(`${PROVIDER}/**`, (route) => {
      asked.push(route.request().url());
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><form><input type="email"></form>' });
    });
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title></head><body><main id="form"></main><script>window.PROPS = ${JSON.stringify(props)};</script><script src="/form.js"></script></body></html>`;
    await context.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/form.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: scripts[asks ? 'asks' : 'free'] })
        : route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
    );
    await tab.goto(`${SITE}/`);
  }

  const show = () => tab.getByRole('button', { name: /Show content/ });
  /**
   * The visitor's Analytics answer, as the consent script keeps it on <html> and announces it, beside a no to Marketing:
   * the form goes by Analytics alone.
   */
  const choose = (choice: 'accept' | 'reject' | null) =>
    tab.evaluate(`(() => {
      const root = document.documentElement;
      const choice = ${JSON.stringify(choice)};
      for (const [name, value] of [[${JSON.stringify(CONSENT_PURPOSE_ATTRS.analytics)}, choice], [${JSON.stringify(CONSENT_CHOICE_ATTR)}, choice && 'reject']])
        value ? root.setAttribute(name, value) : root.removeAttribute(name);
      document.dispatchEvent(new Event(${JSON.stringify(CONSENT_CHOICE_EVENT)}));
    })()`);
  const settle = () => tab.waitForTimeout(200);
  const frames = () => tab.locator('iframe').count();
  const shows = () => show().count();
  /** The frame's attributes, once it is on the page. */
  const framed = async () => {
    await tab.waitForSelector('iframe');
    return tab.evaluate<{ src: string; title: string; sandbox: string; focused: boolean }>(`(() => {
      const f = document.querySelector('iframe');
      return { src: f.getAttribute('src'), title: f.getAttribute('title'), sandbox: f.getAttribute('sandbox'), focused: document.activeElement === f };
    })()`);
  };
  const consentButton = () => tab.locator('[data-so-consent="open"]');

  it('loads the provider’s form only once the visitor presses Show, sandboxed, and moves to it', async () => {
    await open({ destination: DESTINATION, title: 'Our newsletter' });
    await expect.poll(shows).toBe(1);
    expect(await show().innerText()).toContain('Loads from embeds.frame.example');
    await settle();
    expect(await frames()).toBe(0);
    expect(asked).toEqual([]);
    await show().click();
    expect(await framed()).toEqual({
      src: `${PROVIDER}/f/1`,
      title: 'Our newsletter',
      sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
      focused: true
    });
    await expect.poll(() => asked).toEqual([`${PROVIDER}/f/1`]);
  });

  it('loads it at once where the form asks for no press', async () => {
    await open({ destination: DESTINATION, clickToLoad: false });
    expect((await framed()).src).toBe(`${PROVIDER}/f/1`);
    expect(await shows()).toBe(0);
  });

  it('waits for the visitor’s yes on a site that asks, and forgets the press when they withdraw it', async () => {
    await open({ destination: DESTINATION, clickToLoad: false }, true);
    // No yes yet: the reason, and the button that opens the privacy settings, but no Show and nothing loaded.
    await expect.poll(() => consentButton().count()).toBe(1);
    expect(await consentButton().innerText()).toBe('Privacy settings');
    expect(await tab.locator('.so-newsletter__note').innerText()).toContain('embeds.frame.example');
    await settle();
    expect([await frames(), await shows()]).toEqual([0, 0]);
    await choose('reject');
    await settle();
    expect(await frames()).toBe(0);
    expect(asked).toEqual([]);
    // A yes loads a form that asks for no press.
    await choose('accept');
    expect((await framed()).src).toBe(`${PROVIDER}/f/1`);
    // Withdrawn, the form goes, and the page asks again.
    await choose(null);
    await expect.poll(frames).toBe(0);
    expect(await consentButton().count()).toBe(1);
    expect(asked).toEqual([`${PROVIDER}/f/1`]);
  });

  it('asks for a press again after a withdrawn yes, never loading the form unasked', async () => {
    await open({ destination: DESTINATION }, true);
    await choose('accept');
    await expect.poll(shows).toBe(1);
    await show().click();
    await expect.poll(() => asked).toEqual([`${PROVIDER}/f/1`]);
    await choose('reject');
    await expect.poll(frames).toBe(0);
    await choose('accept');
    await expect.poll(shows).toBe(1);
    await settle();
    expect(await frames()).toBe(0);
    expect(asked).toEqual([`${PROVIDER}/f/1`]);
    // A second press loads it again.
    await show().click();
    await expect.poll(() => asked.length).toBe(2);
  });
});
