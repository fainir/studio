/**
 * Calendly in Embed blocks (#5780): a scheduling link or Calendly's inline widget code is its page in a frame, read
 * the same by the editor and the published site, with the settings Calendly takes written into the address.
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile } from 'svelte/compiler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { InstanceNode, ProjectState } from '@shared/types';

await (await import('../../src/main/packs/installed')).loadBundledPacks(resolve(import.meta.dirname, '..', '..'));
const { createStarterState } = await import('@catalogue/starters');
const { applyOperations } = await import('@pipeline/apply');
const { calendlyLink, checkEmbedUrl, embedBookingDefaults, embedFieldNotes, parseEmbedUrl, withCalendlySetting } =
  await import('@shared/embed');
const { bookingHosts, embedFrameSvelte, EMBED_FRAME_FILE, EMBED_HELPER_FILE } = await import('@generator/embed');
const { siteWidgets } = await import('@engine/widgets');
const { RUNTIME_DIR, generateProject } = await import('@generator/index');

const LINK = 'https://calendly.com/harbour/consultation';
const SCRIPT = '<script type="text/javascript" src="https://assets.calendly.com/assets/external/widget.js" async></script>';
const box = (url: string) =>
  `<div class="calendly-inline-widget" data-url="${url}" data-resize="true" style="min-width:320px;height:700px;"></div>`;
const snippet = (url: string) => `<!-- Calendly inline widget begin -->\n${box(url)}\n${SCRIPT}\n<!-- Calendly inline widget end -->`;

const blank = (ops: EditOperation[] = []): ProjectState => applyOperations(createStarterState('blank', 'Calendly', false), ops).state;
function withEmbed(s: ProjectState, url: string) {
  const r = applyOperations(s, [
    {
      type: 'node.insert',
      owner: { kind: 'page', id: s.site.homePageId },
      parentId: null,
      componentId: 'block.embed',
      props: { url, title: 'Book' }
    }
  ]);
  const node = r.state.pages[r.state.site.homePageId].nodes[r.results[0].nodeId as string] as InstanceNode;
  return { state: r.state, node, def: r.state.components[node.definitionId] };
}

/** Each paste, and the frame address it amounts to. */
const READ: Array<[paste: string, src: string]> = [
  [LINK, LINK],
  ['calendly.com/harbour', 'https://calendly.com/harbour'],
  ['https://www.calendly.com/harbour/consultation/', LINK],
  ['https://calendly.com/d/abc-123-xyz/30min', 'https://calendly.com/d/abc-123-xyz/30min'],
  [`<iframe src="${LINK}?embed_domain=old.example&amp;embed_type=Inline" width="100%"></iframe>`, LINK],
  [snippet(LINK), LINK],
  [box(LINK), LINK],
  [
    snippet('https://calendly.com/harbour?hide_gdpr_banner=1&amp;utm_source=site'),
    'https://calendly.com/harbour?utm_source=site&hide_gdpr_banner=1'
  ],
  [
    `${LINK}?primary_color=%23AABBCC&hide_event_type_details=1&month=2026-12&text_color=101010&background_color=ffffff`,
    `${LINK}?month=2026-12&hide_event_type_details=1&background_color=ffffff&text_color=101010&primary_color=aabbcc`
  ],
  // Settings that say nothing usable, or two things at once, are left to Calendly.
  [`${LINK}?primary_color=red&text_color=fff&hide_gdpr_banner=0&hide_event_type_details=true`, LINK],
  [`${LINK}?primary_color=000000&primary_color=ffffff&hide_gdpr_banner=1&hide_gdpr_banner=0`, LINK],
  [`${LINK}#main`, LINK],
  ['https://calendly.com/d/abc-123-xyz', 'https://calendly.com/d/abc-123-xyz'],
  [`${LINK}/2026-12-20T10:00:00-05:00`, `${LINK}/2026-12-20T10:00:00-05:00`],
  // A "?" inside the query is part of the next setting's name, which then is none of the frame's.
  [`${LINK}?utm_source=site&?hide_gdpr_banner=1`, `${LINK}?utm_source=site&?hide_gdpr_banner=1`],
  [box(`${LINK}?a1=<!--confirmed-->`), `${LINK}?a1=%3C!--confirmed--%3E`]
];

const REFUSED = [
  'https://calendly.com/',
  'https://calendly.com/login',
  'https://calendly.com/Pricing',
  'https://calendly.com/help/how-to-embed-calendly-with-an-iframe',
  'https://calendly.com/app/login',
  'https://calendly.com/%6Cogin',
  'https://calendly.com/harbour/consultation/extra',
  'https://calendly.com/d',
  'https://calendly.com/scheduling/meetings',
  'https://help.calendly.com/hc/en-us',
  'http://calendly.com/harbour',
  'javascript:alert(1)//calendly.com/harbour',
  snippet('https://calendly.com/pricing'),
  snippet('http://calendly.com/harbour'),
  snippet('javascript:alert(1)'),
  snippet('https://evil.example/harbour'),
  // Anything beyond the widget itself is refused, never run as a widget of its own.
  `${snippet(LINK)}<p>Book now</p>`,
  `${box(LINK)}<script src="https://evil.example/widget.js"></script>`,
  `${box(LINK)}<script src="https://assets.calendly.com/assets/external/widget.js">alert(1)</script>`,
  `${box(LINK)}<script>Calendly.initBadgeWidget({ url: '${LINK}' })</script>`,
  SCRIPT,
  `<div class="calendly-inline-widget"></div>${SCRIPT}`,
  // However it is spelled, Calendly's code never runs as some other widget.
  '<div class="calendly&#45;inline-widget" data-url="https://calendly.com/harbour"></div><script src="https://evil.example/w.js"></script>',
  '<div class="booking"></div><script src="https://assets&#46;calendly.com/assets/external/widget.js"></script>',
  '<div class="booking"></div><script src="https://ASSETS.calendly.com./assets/external/%77idget.js"></script>'
];

describe('Calendly in both embed readers', () => {
  let dir: string;
  let site: {
    parseEmbedUrl: (u: unknown) => unknown;
    embedFrameAddress: (source: { src: string; host: string }, domain: string) => string;
  };
  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'so-calendly-reader-')));
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    writeFileSync(
      join(dir, EMBED_HELPER_FILE),
      generateProject(withEmbed(blank(), LINK).state).get(`${RUNTIME_DIR}/${EMBED_HELPER_FILE}`)!
    );
    site = await import(pathToFileURL(join(dir, EMBED_HELPER_FILE)).href);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(READ)('read %j as %s in the editor and on the site', (paste, src) => {
    const source = { src, host: 'calendly.com', booking: 'calendly' };
    expect(parseEmbedUrl(paste)).toEqual(source);
    expect(site.parseEmbedUrl(paste)).toEqual(source);
    // What is read once reads the same again.
    expect(parseEmbedUrl(src)).toEqual(source);
  });

  it.each(REFUSED)('refuse %j in the editor and on the site alike', (paste) => {
    expect(checkEmbedUrl(paste).status).toBe('unsupported');
    expect(site.parseEmbedUrl(paste)).toBeNull();
  });

  it('leave other code that only mentions the widget as it was', () => {
    const src = 'https://example.com/?utm_campaign=calendly-inline-widget';
    const paste = `<iframe src="${src}"></iframe>`;
    expect(parseEmbedUrl(paste)).toEqual({ src, host: 'example.com' });
    expect(site.parseEmbedUrl(paste)).toEqual({ src, host: 'example.com' });
  });

  it('say what to paste instead', () => {
    const note = (url: string) => embedFieldNotes({ url, title: 'Book' }).url?.error;
    expect(note('https://calendly.com/login')).toContain('isn’t a Calendly booking page');
    expect(note(`${snippet(LINK)}<p>Book now</p>`)).toContain('Paste your scheduling link instead');
  });

  it('tells Calendly which site frames it, in the frame’s address alone', () => {
    expect(site.embedFrameAddress({ src: LINK, host: 'calendly.com' }, 'harbour.example')).toBe(
      `${LINK}?embed_domain=harbour.example&embed_type=Inline`
    );
    expect(site.embedFrameAddress({ src: `${LINK}?hide_gdpr_banner=1`, host: 'calendly.com' }, 'localhost:4173')).toBe(
      `${LINK}?hide_gdpr_banner=1&embed_domain=localhost%3A4173&embed_type=Inline`
    );
    expect(site.embedFrameAddress({ src: 'https://media.example/harbour', host: 'media.example' }, 'harbour.example')).toBe(
      'https://media.example/harbour'
    );
    const frame = embedFrameSvelte(false);
    expect(() => compile(frame, { generate: 'client', filename: EMBED_FRAME_FILE })).not.toThrow();
    expect(frame).toContain('src={address}');
    expect(frame).toContain('embedFrameAddress(source, window.location.host)');
    // The link a visitor follows stays the scheduling page itself.
    expect(frame).toContain('href={source.link ?? source.src}');
  });
});

describe('a Calendly widget snippet on a site', () => {
  it('is a booking calendar that waits for consent, and runs none of its script', () => {
    const { state } = withEmbed(blank([{ type: 'site.update', privacyConsent: true }]), snippet(LINK));
    expect([...siteWidgets(state)]).toEqual([]);
    expect(bookingHosts(state)).toEqual(['calendly.com']);
    const files = generateProject(state);
    expect(files.get(`${RUNTIME_DIR}/${EMBED_HELPER_FILE}`)).not.toContain('widget.js"');
    expect(files.get(`${RUNTIME_DIR}/${EMBED_HELPER_FILE}`)).toContain('export const EMBEDS_ASK = true;');
  });

  it('gets the booking height and title suggestion', () => {
    const { def } = withEmbed(blank(), snippet(LINK));
    expect(embedBookingDefaults(def, { url: snippet(LINK) })).toMatchObject({ size: 'fixed', height: 700 });
    expect(embedFieldNotes({ url: snippet(LINK), title: '' }).title?.error).toContain('“Book a meeting”');
  });
});

describe('the settings written into a Calendly link', () => {
  it('leave Calendly’s cookie banner shown until the author hides it', () => {
    expect(calendlyLink(snippet(LINK))).toBe(LINK);
    const hidden = withCalendlySetting(LINK, 'hide_gdpr_banner', '1');
    expect(hidden).toBe(`${LINK}?hide_gdpr_banner=1`);
    expect(withCalendlySetting(hidden, 'hide_gdpr_banner', '')).toBe(LINK);
  });

  it('change one setting and keep the rest', () => {
    const tracked = `${LINK}?utm_source=site&name=Ada%20Lee`;
    const colored = withCalendlySetting(tracked, 'primary_color', '1a7f64');
    expect(colored).toBe(`${tracked}&primary_color=1a7f64`);
    expect(withCalendlySetting(colored, 'hide_event_type_details', '1')).toBe(`${tracked}&hide_event_type_details=1&primary_color=1a7f64`);
    expect(withCalendlySetting(colored, 'primary_color', '000000')).toBe(`${tracked}&primary_color=000000`);
  });

  it('never write an address too long to be read again', () => {
    const long = `${LINK}?utm_content=${'a'.repeat(2048 - LINK.length - '?utm_content='.length)}`;
    expect(calendlyLink(long)).toBe(long);
    expect(withCalendlySetting(long, 'hide_gdpr_banner', '1')).toBe(long);
    expect(calendlyLink(box(`${LINK}?a1=${'旅'.repeat(250)}`))).toBeNull();
  });

  it('never turn a setting on by changing another', () => {
    const odd = `${LINK}??hide_gdpr_banner=1`;
    expect(calendlyLink(odd)).toBe(odd);
    expect(withCalendlySetting(odd, 'primary_color', '000000')).toBe(`${odd}&primary_color=000000`);
    expect(withCalendlySetting(`${LINK}?a=1&?hide_gdpr_banner`, 'hide_gdpr_banner', '')).toBe(`${LINK}?a=1&?hide_gdpr_banner`);
  });

  it('are offered for Calendly alone', () => {
    expect(calendlyLink('https://cal.com/harbour')).toBeNull();
    expect(calendlyLink('https://calendly.com/login')).toBeNull();
    expect(calendlyLink('')).toBeNull();
    expect(calendlyLink(undefined)).toBeNull();
  });
});
