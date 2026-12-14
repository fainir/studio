/**
 * The Pinterest Tag (#5791): added from its 13-digit tag ID, typed alone or read out of its pasted base code. What
 * `site.update` keeps and refuses, the tags the published website gets (once a visitor accepts Marketing, on a site that
 * asks), and what a withdrawal tells it and clears. Its script in a real browser (consent, page views, leads and
 * withdrawal) is pinterest-tag-browser.test.ts.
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
  setsCookies
} from '@shared/integrations';
import { projectSummary } from '../../src/agent/context';

const ID = '2612345678901';
/** Pinterest's base code as Ads Manager gives it, with enhanced match's placeholders left in. */
const BASE_CODE = `<!-- Pinterest Tag -->
<script>
!function(e){if(!window.pintrk){window.pintrk = function () {
window.pintrk.queue.push(Array.prototype.slice.call(arguments))};var
  n=window.pintrk;n.queue=[],n.version="3.0";var
  t=document.createElement("script");t.async=!0,t.src=e;var
  r=document.getElementsByTagName("script")[0];
  r.parentNode.insertBefore(t,r)}}("https://s.pinimg.com/ct/core.js");
pintrk('load', '${ID}', {em: '<user_email_address>'});
pintrk('page');
</script>
<noscript>
<img height="1" width="1" style="display:none;" alt=""
  src="https://ct.pinterest.com/v3/?event=init&tid=${ID}&pd[em]=<hashed_email_address>&noscript=1" />
</noscript>
<!-- end Pinterest Tag -->`;
const LAYOUT = 'src/routes/+layout.svelte';

const fresh = () => createStarterState('blank', 'Riverside Studio', false);
const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const pinterest = (settings: Record<string, unknown> | null): EditOperation =>
  ({ type: 'site.update', integrations: { pinterestTag: settings } }) as EditOperation;
const kept = (tagId: string) => run(fresh(), pinterest({ tagId })).site.integrations?.pinterestTag?.tagId;

describe('the Pinterest Tag', () => {
  it('keeps the tag ID alone, out of the base code or its image pasted for it', () => {
    for (const pasted of [
      ` ${ID} `,
      BASE_CODE,
      `pintrk("load","${ID}");`,
      `pintrk('load', ${ID})`,
      `<img src="https://ct.pinterest.com/v3/?event=init&amp;tid=${ID}&amp;noscript=1">`,
      `<img src='//ct.pinterest.com/v3/?tid=${ID}&event=init'>`,
      // The one ID a paste names, wherever it is: a tag ID's field holding one is no guess.
      `<!-- ${BASE_CODE} -->`,
      `// pintrk('load', '${ID}'); // Paste this in a <script> tag`
    ]) {
      expect(validateOperation(pinterest({ tagId: pasted })).ok, pasted).toBe(true);
      expect(kept(pasted), pasted).toBe(ID);
    }
    const s = run(fresh(), pinterest({ tagId: ID }));
    expect(projectSummary(s, 1).site).toHaveProperty('integrations', { pinterestTag: { tagId: ID } });
    expect(run(s, pinterest(null)).site.integrations).toBeUndefined();
  });

  it('refuses what is no tag ID, or a paste that names two, saying why', () => {
    for (const [settings, message] of [
      [{}, /^Pinterest Tag: Enter the tag ID/],
      [{ tagId: '261234567890' }, /^Pinterest Tag: A Pinterest tag ID is 13 digits/],
      [{ tagId: '26123456789012' }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: 'YOUR_TAG_ID' }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: `${ID}');alert(1);//` }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: `pintrk('load', '${ID}x')` }, /A Pinterest tag ID is 13 digits/],
      // A tid outside Pinterest's own image address is another service's.
      [{ tagId: `https://other.example/?tid=${ID}` }, /A Pinterest tag ID is 13 digits/],
      // A longer number, or one inside a word, is no tag ID.
      [{ tagId: `pintrk('load', '${ID}4')` }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: `pintrk('load', 'x${ID}')` }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: `pintrk('page'); 1.${ID}` }, /A Pinterest tag ID is 13 digits/],
      // A load call naming its tag by a variable leaves the live ID out: a number beside it is no stand-in.
      ...[`{{Pinterest Tag ID}}`, `tagId`, `"${ID}" + suffix`].flatMap((named) =>
        [`"load"`, `'load'`].map(
          (load) =>
            [
              { tagId: `// was pintrk('load', '${ID}');\npintrk(${load}, ${named});\npintrk('page');` },
              /A Pinterest tag ID is 13 digits/
            ] as const
        )
      ),
      // An escape could spell another ID beside the one shown, so a paste holding one is refused.
      ...[`%32`, `&#50;`, `&#x32;`, `\\x32`, `\\u0032`, `\\62`].map(
        (two) =>
          [
            { tagId: `<img src="https://ct.pinterest.com/v3/?tid=${two}612345678902">\n// pintrk('load', '${ID}');` },
            /A Pinterest tag ID is 13 digits/
          ] as const
      ),
      // The load call and the image naming different tags, whatever the tid's place in the image's address.
      [
        { tagId: `pintrk('load', '${ID}'); <img src="https://ct.pinterest.com/v3/?tid=2612345678902&event=init">` },
        /A Pinterest tag ID is 13 digits/
      ],
      [{ tagId: `https://ct.pinterest.com/v3/?event=init&tid=${ID}&tid=2612345678902` }, /A Pinterest tag ID is 13 digits/],
      // Nothing a // or a </script> sits beside is left out.
      [
        {
          tagId: `const label = 'Tag // live'; pintrk('load', '${ID}');\n<img src="https://ct.pinterest.com/v3/?event=init&tid=2612345678902">`
        },
        /A Pinterest tag ID is 13 digits/
      ],
      [
        { tagId: `pintrk('load', '${ID}');\n// end </script><img src="https://ct.pinterest.com/v3/?event=init&tid=2612345678902">` },
        /A Pinterest tag ID is 13 digits/
      ],
      [{ tagId: `${BASE_CODE}\n${BASE_CODE.replaceAll(ID, '2612345678902')}` }, /A Pinterest tag ID is 13 digits/],
      // An ID left commented out beside a live one, in a script or the page, is still one the paste names: which is meant
      // is never guessed.
      [{ tagId: `/* pintrk('load', '2612345678902'); */\npintrk('load', '${ID}');` }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: `// pintrk('load', '2612345678902');\npintrk('load', '${ID}');` }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: `pintrk('load', /* current */ '${ID}'); /* old: pintrk("load", "2612345678902"); */` }, /A Pinterest tag ID is 13 digits/],
      [{ tagId: `<!-- pintrk('load', '2612345678902'); -->\n${BASE_CODE}` }, /A Pinterest tag ID is 13 digits/],
      [
        { tagId: `<script>//ct.pinterest.com/v3/?event=init&tid=2612345678902\npintrk('load', '${ID}');</script>` },
        /A Pinterest tag ID is 13 digits/
      ],
      [{ tagId: ID.repeat(400) }, /Tag ID is at most/]
    ] as const)
      expect(() => run(fresh(), pinterest(settings)), JSON.stringify(settings).slice(0, 80)).toThrow(message);
  });

  it('is advertising: listed with Google’s, setting cookies, and waiting for Marketing', () => {
    const i = integration('pinterestTag');
    expect([i.category, i.advertising, integrationPurpose(i), setsCookies(i, { tagId: ID })]).toEqual([
      'advertising',
      true,
      'marketing',
      true
    ]);
    expect(i.setup).toContain('Automatic enhanced match off');
    expect(consentPurposes(run(fresh(), pinterest({ tagId: ID })).site)).toEqual(['analytics', 'marketing']);
  });

  it('puts its tag in the published website’s head, without the image beacon, never in the editor’s preview', () => {
    const s = run(fresh(), pinterest({ tagId: ID }));
    const head = integrationHead(s.site);
    // With Automatic enhanced match off, as the tag's code reads it from the page, whatever the account's settings.
    expect(head).toContain(
      `window.pintrk('load', '${ID}', { debug_aem_enabled: false, debug_aem_fnln_enabled: false, debug_aem_ph_enabled: false, debug_aem_ge_enabled: false, debug_aem_db_enabled: false, debug_aem_loc_enabled: false, debug_aem_external_id_enabled: false });\nwindow.pintrk('page');`
    );
    expect(head).toContain('<script async src="https://s.pinimg.com/ct/core.js"></script>');
    expect(head.match(/pintrk\('page'\)/g)).toHaveLength(1);
    // A page brought back whole counts as a page seen, which a page still waiting on the queue already is.
    expect(head).toContain("addEventListener('pageshow', (e) => e.persisted &&");
    expect(head).not.toContain('pagevisit');
    expect(head).not.toContain('noscript');
    expect(head).not.toContain('ct.pinterest.com');
    const files = generateProject(s);
    expect(files.get(LAYOUT)).toContain('https://s.pinimg.com/ct/core.js');
    // It hears of each page after the first from the published layout.
    expect(files.get(LAYOUT)).toContain('\n\tif (!dev) tellPageChanges();\n');
    expect(files.has('src/lib/siteorigin/runtime/page-changes.js')).toBe(true);
    for (const [path, text] of generateProject(s, { instrument: true }))
      if (path.startsWith('src/')) expect(String(text), path).not.toContain('pinimg.com');
  });

  it('waits for the visitor’s Marketing yes on a site that asks, with all it adds, and nothing for Analytics', () => {
    const s = run(fresh(), pinterest({ tagId: ID }), { type: 'site.update', privacyConsent: true });
    const { now, waits } = publishedHeadParts(s.site);
    expect(waits.marketing).toContain('https://s.pinimg.com/ct/core.js');
    expect(waits.marketing).toContain(
      `window.pintrk('load', '${ID}', { debug_aem_enabled: false, debug_aem_fnln_enabled: false, debug_aem_ph_enabled: false, debug_aem_ge_enabled: false, debug_aem_db_enabled: false, debug_aem_loc_enabled: false, debug_aem_external_id_enabled: false });`
    );
    expect(waits.marketing).toContain('so-page-changes:pinterestTag');
    expect(waits.marketing).toContain("window.pintrk('track', 'lead', { lead_type: form }");
    for (const text of [now, waits.analytics]) {
      expect(text).not.toContain('pinimg.com');
      expect(text).not.toContain('pintrk');
    }
    const head = publishedHead(s);
    const tag = head.indexOf('https://s.pinimg.com/ct/core.js');
    expect(tag).toBeGreaterThan(head.indexOf(`<template id="${CONSENT_TEMPLATE_IDS.marketing}">`));
    expect(tag).toBeLessThan(head.indexOf('</template>', head.indexOf(`<template id="${CONSENT_TEMPLATE_IDS.marketing}">`)));
    expect(head).not.toContain('<noscript><img');
  });

  it('records a sent form as a lead named by the form alone', () => {
    expect(integration('pinterestTag').formEvent!({ tagId: ID })).toEqual({
      ready: 'window.pintrk',
      send: "(form) => new Promise((done) => { const timer = setTimeout(done, 1000); window.pintrk('track', 'lead', { lead_type: form }, () => (clearTimeout(timer), done())); })"
    });
    expect(integration('pinterestTag').event).toBeUndefined();
  });

  it('is told no on a withdrawal of Marketing, and its own cookies, of every name its code and Pinterest give, expire', () => {
    const site = run(fresh(), pinterest({ tagId: ID }), { type: 'site.update', privacyConsent: true }).site;
    expect(consentDenials(site, 'analytics')).toEqual([]);
    const [denial] = consentDenials(site, 'marketing');
    expect(denial).toContain("pin('setconsent', false)");
    expect(denial).toContain('pin.queue.length = 0');
    expect(denial.indexOf('pin.queue.length = 0')).toBeLessThan(denial.indexOf("pin('setconsent', false)"));
    for (const key of ['_epik_ls', '_derived_epik_ls', '_pin_unauth_ls', '_pin_aem_ls', '_pin_a6_ls']) expect(denial).toContain(key);
    const cookies = new RegExp(`^(?:${integrationCookies(site)})$`);
    for (const name of ['_epik', '_epik_fast', '_epiko', '_derived_epik', '_pin_unauth', '_pin_aem', '_nccapi_url', '_pinterest_ct_ua'])
      expect(cookies.test(name), name).toBe(true);
    for (const name of ['_pin', '_pin_unauth_ls', 'x_epik', '_ga']) expect(cookies.test(name), name).toBe(false);
  });

  it('is never loaded or reported to from SiteOrigin Studio’s hidden windows', () => {
    for (const url of [
      'https://s.pinimg.com/ct/core.js',
      'https://s.pinimg.com/ct/lib/main.b8630089.js',
      `https://ct.pinterest.com/v3/?event=init&tid=${ID}`,
      'https://ct.pinterest.com/ct.html',
      'https://a6.pinterest.com/pcv/v1/'
    ])
      expect(quietRequest(url, 'script'), url).toBe(true);
    expect(quietRequest('https://www.pinterest.com/pin/1/', 'subFrame')).toBe(false);
  });
});
