/**
 * The TikTok Pixel (#5790): added from its 20-character pixel ID, typed alone or read out of its pasted base code. What
 * `site.update` keeps and refuses, the tags the published website gets (once a visitor accepts Marketing, on a site that
 * asks), and what a withdrawal tells it and clears. Its script in a real browser (consent, page views, forms and
 * withdrawal) is tiktok-pixel-browser.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { validateOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { generateProject, publishedHead } from '@generator/index';
import { CONSENT_TEMPLATE_IDS, publishedHeadParts } from '@generator/privacy-consent';
import {
  consentDenials,
  consentPurposes,
  integration,
  integrationCookies,
  integrationHead,
  integrationPurpose,
  quietRequest,
  setsCookies,
  TIKTOK_SCRIPT
} from '@shared/integrations';
import { projectSummary } from '../../src/agent/context';

const ID = 'C4A1B2C3D4E5F6G7H8I9';
const OTHER = 'CXYZ0123456789ABCDEF';
/** TikTok's base code as Events Manager gives it. */
const BASE_CODE = `<!-- TikTok Pixel Code Start -->
<script>
!function (w, d, t) {
  w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(
var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};n=document.createElement("script")
;n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;e=document.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)};

  ttq.load('${ID}');
  ttq.page();
}(window, document, 'ttq');
</script>
<!-- TikTok Pixel Code End -->`;
const LAYOUT = 'src/routes/+layout.svelte';

const fresh = () => createStarterState('blank', 'Riverside Studio', false);
const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const tiktok = (settings: Record<string, unknown> | null): EditOperation =>
  ({ type: 'site.update', integrations: { tiktokPixel: settings } }) as EditOperation;
const kept = (pixelId: string) => run(fresh(), tiktok({ pixelId })).site.integrations?.tiktokPixel?.pixelId;

describe('the TikTok Pixel', () => {
  it('keeps the pixel ID alone, in capitals, out of the base code or its script address pasted for it', () => {
    for (const pasted of [
      ` ${ID} `,
      ID.toLowerCase(),
      BASE_CODE,
      `ttq.load("${ID}");`,
      `ttq.load('${ID}', { partner: 'x' })`,
      `<script async src="https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${ID}&lib=ttq"></script>`,
      // The one ID a paste names, wherever it is: a pixel ID's field holding one is no guess.
      `<!-- ${BASE_CODE} -->`
    ]) {
      expect(validateOperation(tiktok({ pixelId: pasted })).ok, pasted).toBe(true);
      expect(kept(pasted), pasted).toBe(ID);
    }
    const s = run(fresh(), tiktok({ pixelId: ID }));
    expect(projectSummary(s, 1).site).toHaveProperty('integrations', { tiktokPixel: { pixelId: ID } });
    expect(run(s, tiktok(null)).site.integrations).toBeUndefined();
  });

  it('refuses what is no pixel ID, or a paste that names two, saying why', () => {
    for (const [settings, message] of [
      [{}, /^TikTok Pixel: Enter the pixel ID/],
      [{ pixelId: ID.slice(1) }, /^TikTok Pixel: A TikTok pixel ID is 20 capital letters and digits/],
      [{ pixelId: `${ID}A` }, /A TikTok pixel ID is 20/],
      [{ pixelId: 'YOUR_PIXEL_ID' }, /A TikTok pixel ID is 20/],
      [{ pixelId: `${ID}');alert(1);//` }, /A TikTok pixel ID is 20/],
      [{ pixelId: `ttq.load('${ID}x')` }, /A TikTok pixel ID is 20/],
      // A load call naming its pixel by a variable leaves the live ID out: an ID beside it is no stand-in.
      [{ pixelId: `// was ttq.load('${ID}');\nttq.load({{TikTok Pixel ID}});\nttq.page();` }, /A TikTok pixel ID is 20/],
      [{ pixelId: `// was ttq.load('${ID}');\nttq.load(pixelId);` }, /A TikTok pixel ID is 20/],
      // An escape could spell another ID beside the one shown.
      [{ pixelId: `ttq.load('${ID}'); // \\x43${OTHER.slice(1)}` }, /A TikTok pixel ID is 20/],
      // Two IDs, a live one and one left commented out alike: which is meant is never guessed.
      [{ pixelId: `/* ttq.load('${OTHER}'); */\nttq.load('${ID}');` }, /A TikTok pixel ID is 20/],
      // A comment inside the live call hides its ID from a plain reading: the commented-out one never wins.
      [{ pixelId: `// ttq.load('${OTHER}');\nttq.load /* current pixel */ ('${ID}');` }, /A TikTok pixel ID is 20/],
      [{ pixelId: `// ttq.load('${OTHER}');\nttq.load(/* current */ '${ID}');` }, /A TikTok pixel ID is 20/],
      [
        { pixelId: `ttq.load('${ID}');\n<script src="https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${OTHER}"></script>` },
        /A TikTok pixel ID is 20/
      ],
      [{ pixelId: `${BASE_CODE}\n${BASE_CODE.replaceAll(ID, OTHER)}` }, /A TikTok pixel ID is 20/],
      [{ pixelId: ID.repeat(400) }, /Pixel ID is at most/]
    ] as const)
      expect(() => run(fresh(), tiktok(settings)), JSON.stringify(settings).slice(0, 80)).toThrow(message);
  });

  it('is advertising: listed with Google’s, setting cookies, and waiting for Marketing', () => {
    const i = integration('tiktokPixel');
    expect([i.category, i.advertising, integrationPurpose(i), setsCookies(i, { pixelId: ID })]).toEqual([
      'advertising',
      true,
      'marketing',
      true
    ]);
    expect(i.setup).toContain('keep single-page application pageview measurement on');
    expect(i.setup).toContain('Keep Automatic Advanced Matching off');
    expect(consentPurposes(run(fresh(), tiktok({ pixelId: ID })).site)).toEqual(['analytics', 'marketing']);
  });

  it('puts its base code in the published website’s head, with Cookie Consent Mode’s methods, never in the editor’s preview', () => {
    const s = run(fresh(), tiktok({ pixelId: ID }));
    const head = integrationHead(s.site);
    expect(head).toContain(
      "ttq.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent'];"
    );
    expect(head).toContain(`const u = '${TIKTOK_SCRIPT}';`);
    expect(head).toContain(`ttq.load('${ID}');\n\tttq.page();`);
    // One page call: TikTok's own single-page application measurement counts each page after it.
    expect(head.match(/ttq\.page\(\)/g)).toHaveLength(1);
    expect(integration('tiktokPixel').pageChanges).toBeUndefined();
    // Nothing waits for consent on a site that does not ask.
    expect(head).not.toContain('grantConsent()');
    const files = generateProject(s);
    expect(files.get(LAYOUT)).toContain(TIKTOK_SCRIPT);
    expect(files.has('src/lib/siteorigin/runtime/page-changes.js')).toBe(false);
    for (const [path, text] of generateProject(s, { instrument: true }))
      if (path.startsWith('src/')) expect(String(text), path).not.toContain('analytics.tiktok.com');
  });

  it('waits for the visitor’s Marketing yes on a site that asks, and grants it, with nothing for Analytics', () => {
    const s = run(fresh(), tiktok({ pixelId: ID }), { type: 'site.update', privacyConsent: true });
    const { now, waits } = publishedHeadParts(s.site);
    expect(waits.marketing).toContain(TIKTOK_SCRIPT);
    expect(waits.marketing).toContain(`ttq.load('${ID}');`);
    expect(waits.marketing).toContain('<script>window.ttq.grantConsent();</script>');
    expect(waits.marketing.indexOf('grantConsent();')).toBeGreaterThan(waits.marketing.indexOf(`ttq.load('${ID}')`));
    expect(waits.marketing).toContain("window.ttq.track('SubmitForm', { description: form })");
    for (const text of [now, waits.analytics]) {
      expect(text).not.toContain('tiktok.com');
      expect(text).not.toContain('ttq');
    }
    const head = publishedHead(s);
    const start = head.indexOf(`<template id="${CONSENT_TEMPLATE_IDS.marketing}">`);
    const tag = head.indexOf(TIKTOK_SCRIPT);
    expect(tag).toBeGreaterThan(start);
    expect(tag).toBeLessThan(head.indexOf('</template>', start));
  });

  it('records a sent form as SubmitForm named by the form alone', () => {
    expect(integration('tiktokPixel').formEvent!({ pixelId: ID })).toEqual({
      ready: 'window.ttq?.track',
      send: "(form) => window.ttq.track('SubmitForm', { description: form })"
    });
    expect(integration('tiktokPixel').event).toBeUndefined();
  });

  it('is revoked on a withdrawal of Marketing, and its own cookies, the pixel’s session one included, expire', () => {
    const site = run(fresh(), tiktok({ pixelId: ID }), { type: 'site.update', privacyConsent: true }).site;
    expect(consentDenials(site, 'analytics')).toEqual([]);
    const [denial] = consentDenials(site, 'marketing');
    expect(denial).toContain('tt.revokeConsent()');
    expect(denial).toContain('tt.length = 0');
    expect(denial).toContain('tt._i = {}');
    expect(denial.indexOf('tt.length = 0')).toBeLessThan(denial.indexOf('tt.revokeConsent()'));
    for (const key of ['tt_appInfo', 'tt_sessionId', 'tt_pixel_session_index']) expect(denial).toContain(key);
    const cookies = new RegExp(`^(?:${integrationCookies(site)})$`);
    for (const name of ['_ttp', '_tt_enable_cookie', 'ttcsid', `ttcsid_${ID}`, 'ttclid']) expect(cookies.test(name), name).toBe(true);
    for (const name of ['_tt', 'ttcsidx', 'x_ttp', '_ga', 'tt_sessionId']) expect(cookies.test(name), name).toBe(false);
  });

  it('is never loaded or reported to from SiteOrigin Studio’s hidden windows', () => {
    for (const url of [
      `${TIKTOK_SCRIPT}?sdkid=${ID}&lib=ttq`,
      'https://analytics.tiktok.com/i18n/pixel/static/main.MTZhMDg2MjAwMQ.js',
      'https://analytics.tiktok.com/api/v2/pixel',
      'https://analytics-ipv6.tiktokw.us/ipv6/enrich_ipv6',
      'https://analytics.pangle-ads.com/api/v2/pixel'
    ])
      expect(quietRequest(url, 'script'), url).toBe(true);
    expect(quietRequest('https://www.tiktok.com/embed/v2/1', 'subFrame')).toBe(false);
  });
});
