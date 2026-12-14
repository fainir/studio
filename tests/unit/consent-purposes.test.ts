/**
 * Separate Analytics and Marketing consent (#5766): which purposes a site that asks for consent asks about (Marketing
 * only beside an advertising service), the banner, styles and visitor text each site gets, the fingerprint of what
 * waits for each purpose, so a change asks again about its own purpose alone, and what Turnstile's check and embedded
 * widgets go by. The banner at work in a browser is privacy-consent-browser.test.ts's.
 */
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { installComponent, makeInstance } from '@engine/install';
import { applyOperations } from '@pipeline/apply';
import { generateProject, publishedHead, STYLES_DIR } from '@generator/index';
import {
  CONSENT_BANNER,
  CONSENT_CSS,
  CONSENT_KEYS,
  CONSENT_PURPOSE_KEYS,
  CONSENT_PURPOSES_BANNER,
  CONSENT_PURPOSES_CSS,
  CONSENT_TEMPLATE_ID,
  asksPurposes,
  consentBanner,
  consentKeys,
  consentPolicies,
  consentPolicy,
  publishedHeadParts,
  showsConsent,
  widgetHosts
} from '@generator/privacy-consent';
import { embedFrameSvelte } from '@generator/embed';
import { showsTurnstile, turnstileJs } from '@generator/turnstile';
import { CONSENT_CHOICE_ATTR, CONSENT_PURPOSE_ATTRS, consentPurposes, purposeIntegrations, runsAdvertising } from '@shared/integrations';
import { VISITOR_TEXT_GROUPS, VISITOR_TEXT_KEYS, builtInVisitorText } from '@shared/visitor-text';
import { BUILT_IN_LANGUAGES } from '@shared/built-in-language';

const LAYOUT = 'src/routes/+layout.svelte';
const SITE_CSS = `${STYLES_DIR}/site.css`;
const VISITOR_TEXT = 'src/lib/siteorigin/runtime/visitor-text.js';
const GA = { measurementId: 'G-AB12CD34EF' };
const ADS = { conversionId: 'AW-123456789', label: 'AbC-D_efG123' };

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const integrations = (patch: Record<string, unknown>): EditOperation => ({ type: 'site.update', integrations: patch }) as EditOperation;
/** A site that asks for consent, with these integrations. */
const asking = (patch: Record<string, unknown>) =>
  run(createStarterState('blank', 'Riverside Studio', false), integrations(patch), { type: 'site.update', privacyConsent: true });
/** The consent script's body, after the template it adds. */
const script = (s: ProjectState) => /<\/template>\n<script>([\s\S]*?)<\/script>/.exec(publishedHead(s))![1];
/** The fingerprints the script carries. */
const carried = (s: ProjectState) => JSON.parse(/POLICY = (\{[^}]*\})/.exec(publishedHead(s))![1]) as Record<string, string>;

describe('the purposes a site asks visitors about', () => {
  it('asks about Marketing only beside an advertising service the website runs', () => {
    expect(consentPurposes(asking({ googleAnalytics: GA }).site)).toEqual(['analytics']);
    // Google Analytics is listed with the advertising services but is not one.
    expect(runsAdvertising(asking({ googleAnalytics: GA }).site)).toBe(false);
    expect(consentPurposes(asking({ googleAnalytics: GA, googleAds: ADS }).site)).toEqual(['analytics', 'marketing']);
    // Google Ads without a conversion label still sets its cookies; one whose ID cannot be used is not loaded at all.
    expect(consentPurposes(asking({ googleAds: { conversionId: ADS.conversionId } }).site)).toEqual(['analytics', 'marketing']);
    const unusable = asking({ googleAnalytics: GA });
    unusable.site.integrations = { ...unusable.site.integrations, googleAds: { conversionId: 'nope' } } as never;
    expect(consentPurposes(unusable.site)).toEqual(['analytics']);
  });

  it('keeps each purpose’s integrations apart, and leaves out keys that are no integration', () => {
    const s = asking({ googleAnalytics: GA, googleAds: ADS, fathom: { siteId: 'ABCDEFGH' } });
    s.site.integrations = { ...s.site.integrations, typo: { id: 1 } } as never;
    expect(Object.keys(purposeIntegrations(s.site, 'analytics').integrations!)).toEqual(['googleAnalytics', 'fathom']);
    expect(Object.keys(purposeIntegrations(s.site, 'marketing').integrations!)).toEqual(['googleAds']);
    expect(s.site.integrations).toHaveProperty('typo');
  });
});

describe('the banner each site shows', () => {
  it('asks about each purpose with a box for it on a site with an advertising service, in one held template', () => {
    const s = asking({ googleAnalytics: GA, googleAds: ADS });
    expect(showsConsent(s)).toBe(true);
    expect(asksPurposes(s)).toBe(true);
    expect(consentBanner(s)).toBe(CONSENT_PURPOSES_BANNER);
    const files = generateProject(s);
    const layout = files.get(LAYOUT)!;
    expect(layout).toContain(CONSENT_PURPOSES_BANNER);
    expect(layout).not.toContain(CONSENT_BANNER);
    for (const purpose of ['analytics', 'marketing'])
      expect(layout).toContain(
        `<input type="checkbox" class="so-consent__check" id="so-consent-${purpose}" data-so-consent-purpose="${purpose}" aria-describedby="so-consent-${purpose}-info" />`
      );
    for (const answer of ['accept', 'reject', 'save']) expect(layout).toContain(`data-so-consent="${answer}"`);
    for (const generate of ['server', 'client'] as const)
      expect(() => compile(layout, { generate, filename: '+layout.svelte' })).not.toThrow();
    expect(files.get(SITE_CSS)).toContain(`${CONSENT_CSS}${CONSENT_PURPOSES_CSS}`);
    // Telling each purpose's services apart is #5774's: everything still waits in one template.
    expect(publishedHead(s).match(new RegExp(`<template id="${CONSENT_TEMPLATE_ID}">`, 'g'))).toHaveLength(1);
  });

  it('keeps one answer, and only its words and rules, on a site without an advertising service', () => {
    const s = asking({ googleAnalytics: GA });
    expect(asksPurposes(s)).toBe(false);
    expect(consentBanner(s)).toBe(CONSENT_BANNER);
    const files = generateProject(s);
    expect(files.get(LAYOUT)).toContain(CONSENT_BANNER);
    expect(files.get(LAYOUT)).not.toContain('class="so-consent__check"');
    expect(files.get(SITE_CSS)).toContain(CONSENT_CSS);
    expect(files.get(SITE_CSS)).not.toContain('.so-consent__purposes');
  });

  it('gives each site the words of its own banner alone', () => {
    const words = (s: ProjectState) => generateProject(s).get(VISITOR_TEXT)!;
    const one = asking({ googleAnalytics: GA });
    const both = asking({ googleAnalytics: GA, googleAds: ADS });
    expect(consentKeys(one)).toEqual([
      'consentTitle',
      'consentMessage',
      'consentSettings',
      'consentClose',
      'consentAccept',
      'consentReject'
    ]);
    expect(consentKeys(both)).toEqual(['consentTitle', 'consentMessage', 'consentSettings', 'consentClose', ...CONSENT_PURPOSE_KEYS]);
    for (const key of CONSENT_PURPOSE_KEYS) expect(words(one)).not.toContain(`"${key}"`);
    for (const key of ['consentAccept', 'consentReject']) expect(words(both)).not.toContain(`"${key}"`);
    const english = builtInVisitorText('en') as Record<string, string>;
    for (const key of CONSENT_PURPOSE_KEYS) expect(words(both)).toContain(`"${key}": ${JSON.stringify(english[key])}`);
    expect(words(both)).toContain('"consentAcceptAll": "Accept all"');
    expect(words(both)).toContain('"consentSave": "Save choices"');
    expect(consentKeys(run(both, { type: 'site.update', privacyConsent: false }))).toEqual([]);
  });

  it('has every word the banners say in every built-in language, and in Site settings', () => {
    expect(CONSENT_KEYS.every((k) => (VISITOR_TEXT_KEYS as readonly string[]).includes(k))).toBe(true);
    const fields = VISITOR_TEXT_GROUPS.find((g) => g.label === 'Privacy')!.fields.map((f) => f.key as string);
    expect(fields).toEqual(expect.arrayContaining(CONSENT_KEYS));
    const english = builtInVisitorText('en') as Record<string, string>;
    // A form's Turnstile check goes by Analytics: its description says so.
    expect(english.consentAnalyticsInfo).toContain('security checks on forms');
    for (const language of BUILT_IN_LANGUAGES) {
      const text = builtInVisitorText(language) as Record<string, string>;
      for (const key of CONSENT_PURPOSE_KEYS) expect(text[key]?.trim(), `${language} ${key}`).toBeTruthy();
      // Each description is the language's own.
      if (language !== 'en')
        for (const key of ['consentAnalyticsInfo', 'consentMarketingInfo']) expect(text[key], `${language} ${key}`).not.toBe(english[key]);
    }
  });
});

describe('the fingerprint of what waits for each purpose', () => {
  it('fingerprints Analytics as before on a site without an advertising service', () => {
    const s = asking({ googleAnalytics: GA });
    expect(consentPolicies(s)).toEqual({ analytics: consentPolicy(publishedHeadParts(s.site).waits, showsTurnstile(s), widgetHosts(s)) });
    expect(carried(s)).toEqual(consentPolicies(s));
  });

  it('asks again only about the purpose whose services changed', () => {
    const ga = asking({ googleAnalytics: GA });
    const both = run(ga, integrations({ googleAds: ADS }));
    expect(carried(both)).toEqual(consentPolicies(both));
    // Adding Google Ads beside Google Analytics, on the Google tag they share, asks about Marketing alone.
    expect(consentPolicies(both).analytics).toBe(consentPolicies(ga).analytics);
    expect(consentPolicies(both).marketing).toMatch(/^[0-9a-f]{16}$/);
    // A new conversion label is Marketing's change.
    const relabelled = run(both, integrations({ googleAds: { ...ADS, label: 'ZyX-W_vuT987' } }));
    expect(consentPolicies(relabelled).analytics).toBe(consentPolicies(both).analytics);
    expect(consentPolicies(relabelled).marketing).not.toBe(consentPolicies(both).marketing);
    // Another analytics service, or the head code's scripts, are Analytics's.
    for (const changed of [
      run(both, integrations({ googleAnalytics: { measurementId: 'G-ZZ12CD34EF' } })),
      run(both, integrations({ fathom: { siteId: 'ABCDEFGH' } })),
      run(both, { type: 'site.update', headCode: '<script src="https://cdn.example.com/chat.js"></script>' })
    ]) {
      expect(consentPolicies(changed).analytics).not.toBe(consentPolicies(both).analytics);
      expect(consentPolicies(changed).marketing).toBe(consentPolicies(both).marketing);
    }
  });

  it('counts a form’s Turnstile check as Analytics’s, with or without an advertising service', () => {
    for (const patch of [{ googleAnalytics: GA }, { googleAnalytics: GA, googleAds: ADS }]) {
      const site = () =>
        run(createStarterState('business', 'Riverside Studio', false), integrations(patch), { type: 'site.update', privacyConsent: true });
      const without = site();
      const checked = site();
      const def = checked.components[installComponent(checked, 'contact.form')];
      expect(def).toBeDefined();
      const node = makeInstance(def, {
        provider: 'endpoint',
        endpoint: 'https://formspree.io/f/abc123',
        turnstileSiteKey: '0x4AAAAAAADnPIDROrmt1Wwj'
      });
      const home = checked.pages[checked.site.homePageId];
      home.nodes[node.id] = node;
      home.rootIds.push(node.id);
      expect([showsTurnstile(without), showsTurnstile(checked)]).toEqual([false, true]);
      // Only a page that may have loaded the check reloads once Analytics is taken back.
      expect([script(without), script(checked)].map((body) => /const ALONE = (true|false);/.exec(body)?.[1])).toEqual(['false', 'true']);
      expect(consentPolicies(checked).analytics).not.toBe(consentPolicies(without).analytics);
      expect(consentPolicies(checked).marketing).toBe(consentPolicies(without).marketing);
    }
  });
});

describe('the consent script', () => {
  it('parses for a banner of one answer and one with a box for each purpose', () => {
    for (const s of [asking({ googleAnalytics: GA }), asking({ googleAnalytics: GA, googleAds: ADS })])
      expect(() => new Script(script(s))).not.toThrow();
  });

  it('says on <html> whether what waits may run, and each purpose’s answer', () => {
    const both = script(asking({ googleAnalytics: GA, googleAds: ADS }));
    expect(both).toContain(JSON.stringify(CONSENT_CHOICE_ATTR));
    expect(both).toContain(`const SAYS = ${JSON.stringify(CONSENT_PURPOSE_ATTRS)};`);
    expect(script(asking({ googleAnalytics: GA }))).toContain(
      `const SAYS = ${JSON.stringify({ analytics: CONSENT_PURPOSE_ATTRS.analytics })};`
    );
  });
});

describe('what goes by Analytics alone', () => {
  it('loads Turnstile’s check and an embedded widget once the visitor accepts Analytics, whatever they say to Marketing', () => {
    const s = asking({ googleAnalytics: GA, googleAds: ADS });
    expect(turnstileJs(s)).toContain(`document.documentElement.getAttribute('${CONSENT_PURPOSE_ATTRS.analytics}') === 'accept'`);
    expect(turnstileJs(s)).not.toContain(CONSENT_CHOICE_ATTR);
    expect(embedFrameSvelte()).toContain(`document.documentElement.getAttribute('${CONSENT_PURPOSE_ATTRS.analytics}') === 'accept'`);
    expect(embedFrameSvelte()).not.toContain(CONSENT_CHOICE_ATTR);
  });
});
