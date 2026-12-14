/**
 * Booking calendars in Embed blocks (#5769): the booking services both readers recognise, from one list, so the editor
 * and the published site always agree on which addresses are bookings; the placement defaults the inspector offers
 * one; the visitor's consent a site that asks waits for before one loads; and the editor, which never loads one.
 *
 * These tests read a fixture service in place of the production list, through every reader the app has; Calendly's own
 * address rules are in calendly-embed.test.ts.
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile } from 'svelte/compiler';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ComponentDefinition, InstanceNode, OwnerRef, ProjectState } from '@shared/types';
import type { BookingPreset } from '@shared/booking-presets';

const presets = vi.hoisted((): BookingPreset[] => [
  { id: 'fixture', name: 'Fixture', hosts: ['booking.example', 'book.example.net'], height: 680, title: 'Book a call' },
  { id: 'tall', name: 'Tall', hosts: ['tall.example'], height: 5000, title: 'Book a room' }
]);
vi.mock('@shared/booking-presets', () => ({ BOOKING_PRESETS: presets }));

// The setup file loaded the themes, and the readers with them, before this mock: everything is loaded again with it,
// and the committed themes registered on it as the app registers them.
vi.resetModules();
await (await import('../../src/main/packs/installed')).loadBundledPacks(resolve(import.meta.dirname, '..', '..'));
const { createStarterState } = await import('@catalogue/starters');
const { applyOperations } = await import('@pipeline/apply');
const { checkEmbedUrl, embedBookingDefaults, embedBookingOps, embedFieldNotes, embedHiddenProps, parseEmbedUrl } =
  await import('@shared/embed');
const { defFile } = await import('@shared/component-paths');
const { bookingHosts, embedFrameSvelte, embedJs, EMBED_FRAME_FILE, EMBED_HELPER_FILE } = await import('@generator/embed');
const { consentPolicy, showsConsent, widgetHosts } = await import('@generator/privacy-consent');
const { consentChange } = await import('@pipeline/consent-review');
const { RUNTIME_DIR, generateProject } = await import('@generator/index');
const { publishedHead } = await import('@generator/routes');
const { projectHandover } = await import('../../src/main/handover');
const { accessibilityProblems } = await import('@generator/checks');

const CALENDAR = 'https://booking.example/harbour/consultation';
const home = (s: ProjectState): OwnerRef => ({ kind: 'page', id: s.site.homePageId });
const blank = (ops: EditOperation[] = []): ProjectState => applyOperations(createStarterState('blank', 'Bookings', false), ops).state;
const asking = () => blank([{ type: 'site.update', privacyConsent: true }]);
/** `s` with an embed of `componentId` on its home page holding `url`, and the new placement. */
function withEmbed(s: ProjectState, url: unknown, props: Record<string, unknown> = {}, componentId = 'block.embed') {
  const r = applyOperations(s, [
    { type: 'node.insert', owner: home(s), parentId: null, componentId, props: { url, title: 'Book', ...props } }
  ]);
  const nodeId = r.results[0].nodeId as string;
  const node = r.state.pages[r.state.site.homePageId].nodes[nodeId] as InstanceNode;
  return { state: r.state, node, def: r.state.components[node.definitionId] };
}

/** Pastes both readers read alike: booking calendars of the fixture service, and content that is no booking. */
const PASTES: Array<[paste: string, booking: string | undefined]> = [
  [CALENDAR, 'fixture'],
  ['booking.example/harbour', 'fixture'],
  ['https://www.booking.example/harbour?month=2026-12', 'fixture'],
  ['//book.example.net/harbour', 'fixture'],
  ['<iframe src="https://booking.example/harbour" width="100%" height="680" frameborder="0"></iframe>', 'fixture'],
  ['<iframe src="https&#58;//book.example.net/a?x=1&amp;y=2"></iframe>', 'fixture'],
  ['https://tall.example/rooms', 'tall'],
  // Each service's sites exactly: a subdomain, or a site that only ends the same way, is another site.
  ['https://app.booking.example/harbour', undefined],
  ['https://notbooking.example/harbour', undefined],
  ['https://booking.example.evil.test/harbour', undefined],
  ['https://media.example/harbour', undefined],
  ['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', undefined]
];
const REFUSED = [
  'http://booking.example/harbour',
  'https://user:pw@booking.example/harbour',
  'https://booking.example:8443/harbour',
  '<iframe srcdoc="<p>hi</p>"></iframe>',
  // Code with a script of its own is no frame, whatever site it names.
  '<iframe src="https://booking.example/harbour"></iframe><script>alert(1)</script>',
  '<div class="booking"></div><script>window.book()</script>',
  '<div data-url="https://booking.example/harbour"></div><script src="javascript:alert(1)"></script>'
];

describe('the booking services both readers recognise', () => {
  let dir: string;
  let site: { parseEmbedUrl: (u: unknown) => unknown; EMBEDS_ASK: boolean };
  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'so-booking-reader-')));
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    // The reader as a published site writes it, which reads the services the app knows.
    writeFileSync(
      join(dir, EMBED_HELPER_FILE),
      generateProject(withEmbed(blank(), CALENDAR).state).get(`${RUNTIME_DIR}/${EMBED_HELPER_FILE}`)!
    );
    site = await import(pathToFileURL(join(dir, EMBED_HELPER_FILE)).href);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('make no address a booking while they name no service', () => {
    expect(parseEmbedUrl(CALENDAR, [])).toEqual({ src: CALENDAR, host: 'booking.example' });
    expect(embedJs(new Map(), false, [])).toContain('const BOOKINGS = [];');
  });

  it.each(PASTES)('read %j as the same content in the editor and on the site', (paste, booking) => {
    const ours = parseEmbedUrl(paste);
    expect(ours).not.toBeNull();
    expect(ours?.booking).toBe(booking);
    expect(Object.hasOwn(ours!, 'booking')).toBe(booking !== undefined);
    expect(site.parseEmbedUrl(paste)).toEqual(ours);
  });

  it.each(REFUSED)('refuse %j in the editor and on the site alike', (paste) => {
    expect(parseEmbedUrl(paste)).toBeNull();
    expect(site.parseEmbedUrl(paste)).toBeNull();
  });

  it('leave a widget a widget: its scripts’ sites make no booking, and a script of its own is still refused', () => {
    const widget =
      '<div class="booking-inline" data-url="https://booking.example/harbour"></div><script src="https://booking.example/widget.js" async></script>';
    const check = checkEmbedUrl(widget);
    expect(check.status).toBe('ok');
    if (check.status !== 'ok') return;
    expect(check.source.widget?.hosts).toEqual(['booking.example']);
    expect(check.source.booking).toBeUndefined();
    expect(checkEmbedUrl('<div></div><script>alert(1)</script>')).toEqual({
      status: 'unsupported',
      message: 'A <script> in this code has script written inside it. Only scripts loaded from an https:// address can run.'
    });
  });

  it('carry no editor code and import nothing in the site’s copy', () => {
    const js = embedJs(new Map(), true);
    expect(js).toContain(
      'const BOOKINGS = [{"id":"fixture","hosts":["booking.example","book.example.net"]},{"id":"tall","hosts":["tall.example"]}];'
    );
    expect(js).not.toMatch(/\bimport\b|\brequire\(|data-so-|__so|siteorigin-bridge|window\.|document\./);
    // Only what the reader needs: a service's name, height and title stay in the editor.
    expect(js).not.toMatch(/Book a call|"height"|"name"/);
  });
});

describe('what the inspector says of a booking calendar', () => {
  it('names the service and where it loads from, and suggests a title that says what it is', () => {
    const notes = embedFieldNotes({ url: CALENDAR, title: '' });
    expect(notes.url?.hint).toBe(
      'A Fixture booking calendar. Visitors’ browsers load it from booking.example only when they press Show, once visitors accept if your site asks for their consent. The editor never loads it: see it on your published site.'
    );
    expect(notes.title?.error).toBe(
      'Add a title that says what this is, such as “Book a call”. Without one, screen readers announce only “Content from booking.example”.'
    );
    // A title of invisible characters says nothing either.
    expect(embedFieldNotes({ url: CALENDAR, title: ' ​⁠ ' }).title?.error).toContain('“Book a call”');
    expect(embedFieldNotes({ url: CALENDAR, title: 'Book a consultation' }).title).toBeUndefined();
    expect(embedFieldNotes({ url: CALENDAR, title: 'Book', clickToLoad: false }).url?.hint).toContain('as the page opens');
  });

  it('says nothing of bookings for other content', () => {
    const notes = embedFieldNotes({ url: 'https://media.example/harbour', title: '' });
    expect(notes.url?.hint).toBe(
      'Content from media.example. Visitors’ browsers load it from media.example only when they press Show. The editor never loads it: see it on your published site.'
    );
    expect(notes.title?.error).toContain('such as “Book a consultation”');
  });

  it('reports a booking calendar with no title among the site’s problems, with its suggestion', () => {
    const { state, node } = withEmbed(blank(), CALENDAR, { title: '' });
    const page = state.pages[state.site.homePageId];
    const { videos } = accessibilityProblems(state, home(state), page);
    expect(videos.find((v) => v.nodeId === node.id)).toMatchObject({ kind: 'embed', problem: 'title' });
    expect(videos.find((v) => v.nodeId === node.id)?.message).toContain('such as “Book a call”');
  });

  it('offers the service’s height in one step, on either embed, while the placement keeps an aspect ratio', () => {
    for (const componentId of ['media.embed', 'block.embed']) {
      const { def } = withEmbed(blank(), CALENDAR, {}, componentId);
      expect(embedBookingDefaults(def, { url: CALENDAR })).toMatchObject({ size: 'fixed', height: 680, preset: { id: 'fixture' } });
      expect(embedBookingDefaults(def, { url: CALENDAR, size: '4:3' })).toMatchObject({ size: 'fixed', height: 680 });
      // Within the heights a frame allows.
      expect(embedBookingDefaults(def, { url: 'https://tall.example/rooms' })?.height).toBe(1600);
      // A fixed height already chosen is the author's.
      expect(embedBookingDefaults(def, { url: CALENDAR, size: 'fixed', height: 900 })).toBeNull();
      // Only for a booking calendar a service names.
      expect(embedBookingDefaults(def, { url: 'https://media.example/harbour' })).toBeNull();
      expect(embedBookingDefaults(def, { url: '' })).toBeNull();
      // Nothing bound to data, which is known only where the page renders.
      expect(embedBookingDefaults(def, { url: { $entry: 'calendar' } })).toBeNull();
      expect(embedBookingDefaults(def, { url: CALENDAR, size: { $prop: 'shape' } })).toBeNull();
      expect(embedBookingDefaults(def, { url: CALENDAR, height: { $prop: 'tall' } })).toBeNull();
    }
    expect(embedBookingDefaults(undefined, { url: CALENDAR })).toBeNull();
    // An embed whose design offers no fixed size has none to offer.
    const { def } = withEmbed(blank(), CALENDAR);
    const ratios = structuredClone(def);
    if (ratios.properties.size?.type === 'enum')
      ratios.properties.size.options = ratios.properties.size.options.filter((o) => o?.value !== 'fixed');
    expect(embedBookingDefaults(ratios, { url: CALENDAR })).toBeNull();
  });

  it('gives a booking calendar its height as one edit, which shows the Height field', () => {
    const { state, node, def } = withEmbed(blank(), CALENDAR);
    const offer = embedBookingDefaults(def, node.props)!;
    const ops = embedBookingOps(home(state), node.id, offer);
    expect(ops).toEqual([
      { type: 'instance.setProp', owner: home(state), nodeId: node.id, prop: 'size', value: 'fixed' },
      { type: 'instance.setProp', owner: home(state), nodeId: node.id, prop: 'height', value: 680 }
    ]);
    const r = applyOperations(state, ops);
    const after = r.state.pages[r.state.site.homePageId].nodes[node.id] as InstanceNode;
    expect(after.props).toMatchObject({ size: 'fixed', height: 680 });
    // The Height field shows once the frame reads it, and nothing more is offered.
    expect(embedHiddenProps(def, after.props)).toEqual([]);
    expect(embedHiddenProps(def, node.props)).toEqual(['height']);
    expect(embedBookingDefaults(def, after.props)).toBeNull();
  });
});

describe('a booking calendar on a site that asks for consent', () => {
  it('waits for the visitor’s yes, which shows the banner for it alone', () => {
    expect(showsConsent(asking())).toBe(false);
    const { state } = withEmbed(asking(), CALENDAR);
    expect(bookingHosts(state)).toEqual(['booking.example']);
    expect(widgetHosts(state)).toEqual([]);
    expect(showsConsent(state)).toBe(true);
    const files = generateProject(state);
    expect(files.get(`${RUNTIME_DIR}/${EMBED_HELPER_FILE}`)).toContain('export const EMBEDS_ASK = true;');
    const layout = files.get('src/routes/+layout.svelte') ?? '';
    expect(layout).toContain('so-consent');
    // Fingerprinted by the calendar's site, so a choice made before it was added is asked again.
    // As what Analytics answers for: it waits for that alone, like a widget.
    expect(publishedHead(state)).toContain(`POLICY = {"analytics":"${consentPolicy('', false, [], ['booking.example'])}"}`);
    expect(publishedHead(state)).toContain('const ALONE = true;');
    // And the words it says while it waits.
    expect(files.get(`${RUNTIME_DIR}/visitor-text.js`)).toContain('embedConsent');
  });

  it('asks nothing on a site that doesn’t ask, and other content asks nothing on one that does', () => {
    const { state } = withEmbed(blank(), CALENDAR);
    expect(showsConsent(state)).toBe(false);
    expect(generateProject(state).get(`${RUNTIME_DIR}/${EMBED_HELPER_FILE}`)).toContain('export const EMBEDS_ASK = false;');
    const plain = withEmbed(asking(), 'https://media.example/harbour').state;
    expect(bookingHosts(plain)).toEqual([]);
    expect(showsConsent(plain)).toBe(false);
    expect(generateProject(plain).get(`${RUNTIME_DIR}/visitor-text.js`)).not.toContain('embedConsent');
  });

  it('asks again for a calendar from a new site, and not for another from the same one', () => {
    const one = withEmbed(asking(), CALENDAR).state;
    const two = withEmbed(one, 'https://booking.example/harbour/follow-up').state;
    expect(bookingHosts(two)).toEqual(['booking.example']);
    const three = withEmbed(two, 'https://book.example.net/harbour').state;
    expect(bookingHosts(three)).toEqual(['book.example.net', 'booking.example']);
    const policy = (hosts: string[]) => consentPolicy('', false, [], hosts);
    expect(policy(['booking.example'])).not.toBe(policy([]));
    expect(policy(['book.example.net', 'booking.example'])).not.toBe(policy(['booking.example']));
    // By which sites, not how many: a calendar moved to another service asks again.
    expect(policy(['book.example.net'])).not.toBe(policy(['booking.example']));
    // A calendar from a site a widget already loads from is still a new thing to ask about.
    expect(policy(['booking.example'])).not.toBe(consentPolicy('', false, ['booking.example']));
    // What a site without calendars asks is fingerprinted as it always was.
    expect(consentPolicy('<script></script>', true, ['assets.calendly.com'], [])).toBe(
      consentPolicy('<script></script>', true, ['assets.calendly.com'])
    );
  });

  it('counts every service’s sites for an address only known where the page renders', () => {
    const everything = ['book.example.net', 'booking.example', 'tall.example'];
    // An address bound to an entry's field could be any service's calendar.
    const { state, node } = withEmbed(asking(), 'https://media.example/harbour');
    const bound = structuredClone(state);
    (bound.pages[bound.site.homePageId].nodes[node.id] as InstanceNode).props.url = { $entry: 'calendar' };
    expect(bookingHosts(bound)).toEqual(everything);
    expect(showsConsent(bound)).toBe(true);
    // So could one a design's own code hands its frame.
    const custom = structuredClone(state);
    const def = custom.components[node.definitionId];
    const own: ComponentDefinition = {
      ...structuredClone(def),
      id: 'custom.booking',
      componentId: 'custom.booking',
      provenance: undefined,
      source: `<script>import EmbedFrame from '$lib/siteorigin/EmbedFrame.svelte';</script><EmbedFrame url="https://booking.example/x" />`
    };
    custom.components[own.id] = own;
    expect(bookingHosts(custom)).toEqual(everything);
    // So could one a design gives an embed design it places from its code.
    const wrapper = structuredClone(state);
    wrapper.components['custom.wrapper'] = {
      ...structuredClone(def),
      id: 'custom.wrapper',
      componentId: 'custom.wrapper',
      provenance: undefined,
      source: `<script>import CompactEmbed from './${defFile(def).split('/').pop()}';</script><CompactEmbed url="https://booking.example/x" />`
    };
    expect(bookingHosts(wrapper)).toEqual(everything);
    // Code written in the project can reach the frame through a module of its own, which no name in its code shows.
    const authored = structuredClone(state);
    authored.components['project.calendar'] = {
      ...structuredClone(def),
      id: 'project.calendar',
      componentId: 'project.calendar',
      owner: 'project',
      provenance: undefined,
      sourcePath: 'src/lib/components/Calendar.svelte',
      source: `<script>import Booking from '$lib/booking.js';</script><Booking />`
    };
    expect(bookingHosts(authored)).toEqual(everything);
    // A copy that still hands its url to the frame, but also places an embed design with an address of its own.
    const both = structuredClone(state);
    both.components['copy.both'] = {
      ...structuredClone(def),
      id: 'copy.both',
      componentId: 'copy.both',
      owner: 'project',
      provenance: { componentId: def.componentId },
      source: `${def.source}\n<script>import CompactEmbed from './${defFile(def).split('/').pop()}';</script><CompactEmbed url="https://booking.example/x" />`
    };
    expect(bookingHosts(both)).toEqual(everything);
    // A copy of the theme's embed that still hands its url to the frame reads its placements' addresses, and its default.
    const copy = structuredClone(state);
    copy.components['copy.embed'] = {
      ...structuredClone(def),
      id: 'copy.embed',
      componentId: 'copy.embed',
      owner: 'project',
      provenance: { componentId: def.componentId }
    } as ComponentDefinition;
    expect(bookingHosts(copy)).toEqual([]);
    // Its placement, moved onto the copy, reads as the copy's.
    const placed = structuredClone(copy);
    const moved = placed.pages[placed.site.homePageId].nodes[node.id] as InstanceNode;
    moved.definitionId = 'copy.embed';
    moved.props.url = 'https://book.example.net/harbour';
    expect(bookingHosts(placed)).toEqual(['book.example.net']);
    const defaulted = structuredClone(copy);
    Object.assign(defaulted.components['copy.embed'].properties.url!, { default: 'https://tall.example/rooms' });
    expect(bookingHosts(defaulted)).toEqual(['tall.example']);
  });

  it('asks nothing of a site whose theme designs show no calendar', () => {
    const business = applyOperations(createStarterState('business', 'Bookings', false), [
      { type: 'site.update', privacyConsent: true }
    ]).state;
    expect(bookingHosts(business)).toEqual([]);
    // With both embeds installed, and other content in them.
    const embeds = withEmbed(withEmbed(business, '', {}, 'media.embed').state, 'https://media.example/harbour').state;
    expect(Object.values(embeds.components).filter((d) => d.componentId === 'media.embed' || d.componentId === 'block.embed')).toHaveLength(
      2
    );
    expect(bookingHosts(embeds)).toEqual([]);
  });

  it('is named when a batch stops the site asking, so the author allows exactly that', () => {
    const { state: before, node } = withEmbed(asking(), CALENDAR);
    const after = applyOperations(before, [{ type: 'site.update', privacyConsent: false }]).state;
    const change = consentChange(before, after);
    expect(change?.loads).toEqual(['booking calendars from booking.example']);
    expect(change?.key).toBe(`consent\u0000${JSON.stringify(['', false, '', [], ['booking.example']])}`);
    // Read from the site the batch leaves: a calendar it also removes releases nothing.
    const gone = applyOperations(after, [{ type: 'node.remove', owner: home(after), nodeId: node.id }]).state;
    expect(consentChange(before, gone)).toBeNull();
  });

  it('stays listed in the handover README', () => {
    const { state } = withEmbed(asking(), CALENDAR);
    const trees = state.site.pageOrder.map((id) => ({ tree: state.pages[id], label: state.pages[id].title }));
    expect(projectHandover(state, trees)).toMatch(/: embedded content/);
    expect(projectHandover(state, trees)).toContain('`booking.example`');
  });
});

describe('the frame that shows a booking calendar', () => {
  it('gates it on the visitor’s yes and the placement’s Show, with one listener for its life', () => {
    const clean = embedFrameSvelte(false);
    expect(() => compile(clean, { generate: 'client', filename: EMBED_FRAME_FILE })).not.toThrow();
    expect(clean).toContain('let consented = $state(!EMBEDS_ASK);');
    // A withdrawn yes forgets the press only on what waited for it: other content the visitor opened stays open.
    expect(clean).toContain("if (!consented && source && (source.widget || source.booking)) shown = '';");
    expect(clean).toContain('const waits = $derived(!!source && (!!source.widget || !!source.booking) && !consented);');
    expect(clean).toContain('const loads = $derived(mounted && !waits && (!clickToLoad || (!!shown && shown === showing)));');
    expect(clean).toContain('{#if loads && !source.widget}');
    expect(clean).toContain('{:else if mounted && waits}');
    expect(clean.match(/addEventListener\('so-consent-choice', heard\)/g)).toHaveLength(1);
    expect(clean).toContain("return () => document.removeEventListener('so-consent-choice', heard);");
  });

  it('is never framed in the editor, which says where it loads from instead', () => {
    const editor = embedFrameSvelte(true);
    expect(() => compile(editor, { generate: 'client', filename: EMBED_FRAME_FILE })).not.toThrow();
    expect(editor).not.toMatch(/<iframe|createElement|EMBEDS_ASK/);
    expect(editor).toContain('The editor doesn’t load embedded content.');
    const { state } = withEmbed(asking(), CALENDAR, { clickToLoad: false });
    expect(generateProject(state, { instrument: true }).get(`${RUNTIME_DIR}/${EMBED_FRAME_FILE}`)).toBe(editor);
  });
});
