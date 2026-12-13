/**
 * Recording a connected source's replies for the import corpus (#5607): the app's own sync of a live source (a test
 * account, or a local install such as Ghost's), every request it makes and every reply it gets kept, then written as a
 * set of replies the replay serves (#5606, tests/unit/helpers/import-replay.ts), made safe to commit first (scrub.ts).
 * `record.ts` runs it by hand; no test suite ever runs that, and a test records a stand-in on this computer instead.
 *
 * Each capture is one sync: the first (`baseline`) of a new project, and each after it of the project the baseline
 * made, as the harness syncs them, after the source was changed to show what the capture is for (one record changed
 * for `changed`, a record deleted for `deleted`, and so on). Every request is kept as the sync made it: through the
 * transport (a JSON API, each redirect a request of its own) and through safe-fetch (a feed, a sheet, a picture, its
 * redirects ending at the address it was read from), in the order they were asked.
 *
 * What is written is only what a person can read before it is committed: UTF-8 JSON, a feed's UTF-8 XML, and each
 * picture as a placeholder of its kind, small and with no metadata, one for each picture the source sent. A recording
 * that holds any other reply is refused, with the reason, and a kind is added here when a set needs it.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EntryDoc, ProjectState } from '@shared/types';
import type { SourceSyncResult } from '@shared/api';
import { createSyncRunner } from '../../src/main/sources/client';
import { createFetchImage, SYNC_PICTURES } from '../../src/main/sources/fetch-image';
import type { RunDeps } from '../../src/main/sources/run';
import { readSecretNames, syncSource, type SyncDeps } from '../../src/main/sources/sync';
import type { Fetch } from '../../src/main/sources/transport';
import type { SafeFetch } from '../../src/main/safe-fetch';
import { sniff } from '../../src/main/safe-fetch/body';
import { isPicture, utf8Text, type Scrubber } from './scrub';
import {
  COLLECTION,
  importImage,
  inProcessWorker,
  plainSession,
  secretStore,
  SOURCE,
  sourceProject,
  type SourceSettings
} from './sync-rig';

/** A request the sync made and what it was answered, as it was, before anything is scrubbed. */
export interface Heard {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
  status: number;
  responseHeaders: Record<string, string>;
  bytes: Buffer;
}

/**
 * The headers of a reply a reader reads (transport.ts, the adapters, safe-fetch): the rest (its framing, cookies, a
 * server's own) are left out. A reader that comes to read another adds it here.
 */
const KEPT_RESPONSE_HEADERS = new Set([
  'content-type',
  'location',
  'link',
  'etag',
  'last-modified',
  'retry-after',
  'x-wp-total',
  'x-wp-totalpages',
  'total',
  'per-page'
]);

/** A request header that names the version of an API a request is read as (Accept-Version, Notion-Version): kept, so the set says it. */
const VERSION_HEADER = /version/i;

const lower = (h: Record<string, string> | Headers | undefined): Record<string, string> =>
  Object.fromEntries([...(h instanceof Headers ? h.entries() : Object.entries(h ?? {}))].map(([k, v]) => [k.toLowerCase(), String(v)]));

const bodyText = (b: unknown): string | undefined =>
  b === undefined || b === null
    ? undefined
    : typeof b === 'string'
      ? b
      : b instanceof Uint8Array
        ? Buffer.from(b).toString('utf8')
        : String(b);

const withoutFragment = (u: string) => (u.includes('#') ? u.slice(0, u.indexOf('#')) : u);

/** Statuses a reply has no body with. */
const NO_BODY = new Set([101, 204, 205, 304]);

/**
 * A log of what a sync asks, in the order it asked: each request has its place when it is made, and its reply when it
 * comes. `fetch` and `safeFetch` wrap the network a sync reads through, reading every reply whole and handing the sync
 * the same.
 */
function recordingNetwork(net: { fetch: Fetch; safeFetch: SafeFetch }) {
  /** Each request's place, and what it heard: a fetch whose redirects are kept as one heard two. */
  let heard: Heard[][] = [];
  const take = () => {
    const out = heard.flat();
    heard = [];
    return out;
  };

  const fetch: Fetch = async (url, init) => {
    const at = heard.push([]) - 1;
    const log = heard;
    const res = await net.fetch(url, init);
    const bytes = NO_BODY.has(res.status) ? Buffer.alloc(0) : Buffer.from(await res.arrayBuffer());
    const method = init.method === 'POST' ? 'POST' : 'GET';
    log[at] = [
      {
        method,
        url,
        headers: lower(init.headers as Record<string, string>),
        body: bodyText(init.body),
        status: res.status,
        responseHeaders: lower(res.headers),
        bytes
      }
    ];
    return new Response(NO_BODY.has(res.status) ? null : bytes, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

  const safeFetch: SafeFetch = async (url, options) => {
    const at = heard.push([]) - 1;
    const log = heard;
    const chunks: Buffer[] = [];
    const sink = options.sink;
    /** Each address the fetch went to, the first and every redirect's, as safe-fetch checks it before it asks. */
    const hops: string[] = [];
    const checkHop = options.checkHop;
    const checkType = options.checkType;
    /**
     * The type of the reply that passed the status check (safe-fetch's core asks the caller about it there): a reply that
     * came, though one then refused for its type or its first bytes (`checkType`, `expect`) is given no status.
     */
    let answeredType: string | undefined;
    /** Whether `checkType` itself refused that type, which the replay's same type is refused for again. */
    let typeRefused = false;
    const got = await net.safeFetch(url, {
      ...options,
      checkHop: (to, from) => {
        const refused = checkHop ? checkHop(to, from) : null;
        if (refused === null) hops.push(withoutFragment(to.href));
        return refused;
      },
      checkType: (type: string) => {
        answeredType = type;
        const refused = checkType ? checkType(type) : null;
        typeRefused = !!refused;
        return refused;
      },
      ...(sink
        ? {
            sink: async (chunk: Uint8Array) => {
              chunks.push(Buffer.from(chunk));
              await sink(chunk);
            }
          }
        : {})
    });
    const method = options.post ? 'POST' : 'GET';
    const first = { method, url, headers: lower(options.headers as Record<string, string>), body: bodyText(options.post?.body) } as const;
    /**
     * The requests to the address that answered `last`: the one asked, then each redirect's, each a redirect to the
     * next. Safe-fetch keeps no redirect's own status, so each is written as a 302: the replay follows any the same way.
     */
    const chain = (last: Omit<Heard, 'method' | 'url' | 'headers' | 'body'>): Heard[] => {
      const urls = hops.length ? [...hops] : [withoutFragment(url)];
      if (got.ok && got.url !== urls.at(-1)) urls.push(got.url);
      return urls.map((u, i) => ({
        ...(i ? { method: 'GET' as const, url: u, headers: {} } : { ...first, url }),
        ...(i < urls.length - 1 ? { status: 302, responseHeaders: { location: urls[i + 1] }, bytes: Buffer.alloc(0) } : last)
      }));
    };
    if (!got.ok) {
      // A reply refused for what it is (an SVG or a HEIC where a sync takes neither) passed the status check first, so it
      // was a success. The replay answers it with its type and no body, which is refused again, for its type or, where
      // the caller takes no empty file (a picture), for its first bytes; none of it was used. A caller that takes an
      // empty file (a CSV) would read the stand-in as one, so its refused reply is kept as no reply at all.
      if (
        got.code === 'unsupported-content' &&
        answeredType !== undefined &&
        (typeRefused || (options.expect !== undefined && !options.expect.includes('empty')))
      ) {
        // A server that names no type for it (Apache for a HEIC) sent no header, and none is written.
        const responseHeaders: Record<string, string> = answeredType ? { 'content-type': answeredType } : {};
        log[at] = chain({ status: 200, responseHeaders, bytes: Buffer.alloc(0) });
        return got;
      }
      // A reply that came, as it came; a fetch that got none (a name not found, a connection refused) has none to keep.
      if (got.status !== undefined)
        log[at] = chain({
          status: got.status,
          responseHeaders: got.retryAfter !== undefined ? { 'retry-after': String(got.retryAfter) } : {},
          bytes: Buffer.alloc(0)
        });
      return got;
    }
    log[at] = chain({
      status: got.status,
      responseHeaders: { 'content-type': got.contentType, ...(got.etag ? { etag: got.etag } : {}) },
      bytes: sink ? Buffer.concat(chunks) : (got.bytes ?? Buffer.alloc(0))
    });
    return got;
  };

  return { fetch, safeFetch, take };
}

/** One capture of a recording: what its sync asked and was answered, and what it did. */
export interface RecordedCapture {
  name: string;
  heard: Heard[];
  result: SourceSyncResult;
  /** The project after it, with what it landed. */
  state: ProjectState;
}

export interface RecordOptions extends SourceSettings {
  /** Each secret the source's settings name (`{ "$secret": "<name>" }`), by its name: what it signs in with. */
  secrets: Readonly<Record<string, string>>;
  /** The syncs to record, by the capture each is written as (`baseline`, `changed`, a variant's), the baseline first. */
  captures: readonly string[];
  /** The network: the platform's fetch and safe-fetch, or a test's. */
  fetch: Fetch;
  safeFetch: SafeFetch;
  checkHost?: RunDeps['checkHost'];
  /** Called before each capture after the baseline, for the source to be changed to show it. */
  before?(capture: string): Promise<void>;
}

/** Each entry of the collection by the external ID of its record. */
export function entriesOf(state: ProjectState): Map<string, EntryDoc> {
  return new Map(Object.values(state.collections[COLLECTION]?.entries ?? {}).map((e) => [String(e.source?.externalId), e]));
}

/**
 * Syncs the source once for each capture, recording each sync. A baseline that fails is no recording, and throws.
 * Later captures may fail: a sync that refuses what it read is what a variant may be for.
 */
export async function recordSource(opts: RecordOptions): Promise<RecordedCapture[]> {
  if (opts.captures[0] !== 'baseline') throw new Error('The first capture is the baseline.');
  // Each a file of the set: a plain name, once.
  for (const c of opts.captures)
    if (!/^[a-z0-9][a-z0-9-]*$/.test(c)) throw new Error(`${c} is no capture's name: use lower-case words and dashes.`);
  if (new Set(opts.captures).size !== opts.captures.length) throw new Error('Each capture is named once.');
  const fail = (m: string) => new Error(m);
  const project = sourceProject(opts, fail);
  const named = readSecretNames(project, project.sources![SOURCE]);
  if ('refused' in named) throw new Error(`The source’s settings name their secrets wrongly: ${named.refused}`);
  const missing = named.names.filter((n) => !opts.secrets[n]);
  if (missing.length) throw new Error(`No value was given for ${missing.join(', ')}, which the source’s settings name.`);
  const net = recordingNetwork(opts);
  const worker = inProcessWorker({
    fetch: net.fetch,
    safeFetch: net.safeFetch,
    fetchImage: createFetchImage(net.safeFetch, { expect: SYNC_PICTURES }),
    ...(opts.checkHost ? { checkHost: opts.checkHost } : {})
  });
  const runner = createSyncRunner(worker.spawn);
  const spoolRoot = mkdtempSync(join(tmpdir(), 'record-spool-'));
  const out: RecordedCapture[] = [];
  try {
    let base = project;
    for (const name of opts.captures) {
      if (out.length) await opts.before?.(name);
      const session = plainSession(out.length ? base : project);
      const deps: SyncDeps = {
        session,
        runner,
        secrets: secretStore(opts.secrets),
        approvals: { approved: async () => true },
        spoolRoot,
        current: () => true,
        importImage
      };
      net.take();
      const result = await syncSource(deps, SOURCE);
      await worker.settled();
      const crash = worker.crashes.splice(0)[0];
      if (crash) throw new Error(`Syncing ${name} crashed the sync`, { cause: crash });
      const heard = net.take();
      if (!out.length) {
        if (!result.ok) throw new Error(`The baseline’s sync failed: ${result.message}`);
        base = session.state;
      }
      out.push({ name, heard, result, state: session.state });
    }
  } finally {
    runner.stop();
    await worker.settled();
    rmSync(spoolRoot, { recursive: true, force: true });
  }
  return out;
}

/** What a capture of a set holds, as the replay reads it. */
interface CaptureFile {
  exchanges: Array<{
    request: {
      method: 'GET' | 'POST';
      origin: string;
      path: string;
      query?: Record<string, string | string[]>;
      headers?: Record<string, string>;
      body?: unknown;
    };
    response: { status: number; headers?: Record<string, string>; body?: string };
  }>;
}

const parseJson = (text: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
};

/** A content type that names XML: a feed's (RSS, Atom, RDF), or XML's own. */
const XML_TYPE = /^(?:application\/(?:(?:rss|atom|rdf)\+)?xml|text\/xml)\s*(?:;|$)/i;

/** A feed by what it is, whatever it is labelled (the feed reader reads one sent as `text/html`): its root element. */
const FEED_ROOT = /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:rss|feed|rdf:RDF)[\s>]/;

/** A reply's body as the set may hold it, or why it may not hold it. */
type Body =
  { kind: 'json'; value: unknown } | { kind: 'xml'; text: string } | { kind: 'picture'; bytes: Buffer } | { kind: 'refused'; why: string };

/**
 * What a reply's body is, by its bytes and its type: a picture by its bytes, whatever it is labelled; JSON that parses
 * (as the transport reads any reply, whatever its type); XML labelled as such. Text must be UTF-8 with no byte order
 * mark, and say no other charset. Anything else is refused.
 */
function bodyOf(type: string, bytes: Buffer): Body {
  if (isPicture(bytes)) {
    const kind = sniff(bytes);
    return (SYNC_PICTURES as readonly string[]).includes(kind)
      ? { kind: 'picture', bytes }
      : { kind: 'refused', why: `a ${kind} picture, which a sync never takes` };
  }
  const charset = /;\s*charset="?([^";\s]+)/i.exec(type)?.[1];
  if (charset && !/^utf-?8$/i.test(charset)) return { kind: 'refused', why: `text in ${charset}, where the recorder keeps UTF-8 alone` };
  const text = utf8Text(bytes);
  if (text === undefined) return { kind: 'refused', why: 'a body that is not UTF-8 text with no byte order mark' };
  const json = parseJson(text);
  if (json.ok) return { kind: 'json', value: json.value };
  if ((XML_TYPE.test(type) && /^\s*</.test(text)) || FEED_ROOT.test(text)) {
    const declared = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(text)?.[1];
    if (declared && !/^utf-?8$/i.test(declared))
      return { kind: 'refused', why: `XML that declares ${declared}, where the recorder keeps UTF-8 alone` };
    return { kind: 'xml', text };
  }
  return {
    kind: 'refused',
    why: `${type ? `a ${type.split(';')[0]}` : 'an untyped'} reply, where the recorder keeps JSON, XML and pictures`
  };
}

/**
 * Whether a reply's body is one a reader reads: a success's, or a JSON error's (transport.ts reads a 400's, its bytes
 * read as UTF-8 however they are written, so one that is not UTF-8 is kept here to be refused, never dropped unseen).
 */
const bodyIsRead = (status: number, bytes: Buffer) => (status >= 200 && status < 300) || parseJson(bytes.toString('utf8')).ok;

/** The most a reply may weigh as the transport reads it (transport.ts): a body pretty-printed past it is written compact. */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;

/** A JSON body as written to the set: indented to be read, unless that makes it more than a reader takes. */
function jsonBody(v: unknown): Buffer {
  const pretty = Buffer.from(`${JSON.stringify(v, null, 2)}\n`, 'utf8');
  return pretty.length <= MAX_REPLY_BYTES ? pretty : Buffer.from(JSON.stringify(v), 'utf8');
}

/** The most pictures a set holds: each placeholder is told apart from the others by its colour. */
const MAX_PICTURES = 250;

/**
 * The `n`th placeholder (from 1) for a picture of `kind`: two pixels square, one colour that tells it from every other,
 * with no metadata. The same `n` is the same bytes, so a picture sent in two captures is one picture in each.
 */
async function placeholder(kind: string, n: number): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  const background = { r: (n * 67) % 256, g: (n * 151 + 40) % 256, b: (n * 29 + 90) % 256 };
  return sharp({ create: { width: 2, height: 2, channels: 3, background } })
    .toFormat(kind as 'png' | 'jpeg' | 'webp' | 'gif' | 'avif')
    .toBuffer();
}

/**
 * The files of a set of replies for `captures` (each by its path in the set: `<capture>.json`, and its bodies under
 * `bodies/`), with every secret, personal value and address that expires written over by `scrub`, and each picture a
 * placeholder. Every reply is read for what to write over before any is written, so a value is the same stand-in in
 * each. Throws, with each reason, when a reply is one the set may not hold (bodyOf).
 */
export async function replySetFiles(captures: readonly RecordedCapture[], scrub: Scrubber): Promise<Map<string, Buffer>> {
  const typeOf = (h: Heard) => h.responseHeaders['content-type'] ?? '';
  const refused: string[] = [];
  /** Each kept body, by its capture and place. */
  const bodies = new Map<Heard, Exclude<Body, { kind: 'refused' }>>();
  for (const c of captures)
    c.heard.forEach((h, i) => {
      const where = `${c.name}’s request ${i + 1} (${h.method} ${scrub.text(new URL(scrub.url(h.url)).pathname)})`;
      if (h.method === 'POST' && h.body !== undefined && !parseJson(h.body).ok) refused.push(`${where} posts a body that is not JSON`);
      // A body no reader reads (a redirect's, an error page) is left out, as the replay needs none.
      if (!h.bytes.length || !bodyIsRead(h.status, h.bytes)) return;
      const body = bodyOf(typeOf(h), h.bytes);
      if (body.kind === 'refused') refused.push(`${where} is answered with ${body.why}`);
      else bodies.set(h, body);
      if (body.kind === 'json') scrub.discover(body.value);
      else if (body.kind === 'xml') scrub.discoverText(body.text);
    });
  if (refused.length)
    throw new Error(`The recording holds replies a set does not keep, so nothing was written:\n- ${refused.join('\n- ')}`);

  /** Each picture's placeholder, by the hash of the picture the source sent. */
  const pictures = new Map<string, Buffer>();
  const pictureOf = async (bytes: Buffer) => {
    const hash = createHash('sha256').update(bytes).digest('hex');
    let out = pictures.get(hash);
    if (!out) {
      if (pictures.size >= MAX_PICTURES)
        throw new Error(`The recording holds more than ${MAX_PICTURES} pictures: record a smaller source.`);
      out = await placeholder(sniff(bytes), pictures.size + 1);
      pictures.set(hash, out);
    }
    return out;
  };

  const files = new Map<string, Buffer>();
  /** Each body's file by its bytes, so the same reply in two captures is one file. */
  const byContent = new Map<string, string>();
  for (const c of captures) {
    const exchanges: CaptureFile['exchanges'] = [];
    for (const [i, h] of c.heard.entries()) {
      const asked = new URL(scrub.url(h.url));
      const pairs = [...asked.searchParams].map(([k, v]): [string, string] => [scrub.text(k), scrub.text(v)]);
      const query: Record<string, string | string[]> = {};
      for (const [k, v] of pairs) {
        const had = query[k];
        query[k] = had === undefined ? v : Array.isArray(had) ? [...had, v] : [had, v];
      }
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(h.headers)) {
        const said = scrub.text(v);
        // The API version it reads as, and a credential, as its placeholder: what decides its reply.
        if (VERSION_HEADER.test(k) || said.includes('${secret:')) headers[k] = said;
      }
      const body = h.method === 'POST' && h.body !== undefined ? scrub.json(JSON.parse(h.body) as unknown) : undefined;
      const response: CaptureFile['exchanges'][number]['response'] = { status: h.status };
      const kept: Record<string, string> = {};
      for (const [k, v] of Object.entries(h.responseHeaders)) {
        if (!KEPT_RESPONSE_HEADERS.has(k)) continue;
        // A redirect's address as the request it leads to is written, made whole first: never one left signed by being relative.
        kept[k] = k === 'location' && URL.canParse(v, h.url) ? scrub.text(scrub.url(new URL(v, h.url).href)) : scrub.text(v);
      }
      if (Object.keys(kept).length) response.headers = kept;
      const reply = bodies.get(h);
      if (reply) {
        let bytes: Buffer;
        let ext: string;
        if (reply.kind === 'json') [bytes, ext] = [jsonBody(scrub.json(reply.value)), 'json'];
        else if (reply.kind === 'xml') [bytes, ext] = [Buffer.from(scrub.text(reply.text), 'utf8'), 'xml'];
        else [bytes, ext] = [await pictureOf(reply.bytes), sniff(reply.bytes).replace('jpeg', 'jpg')];
        const key = bytes.toString('base64');
        let file = byContent.get(key);
        if (!file) {
          file = `bodies/${c.name}-${i + 1}.${ext}`;
          byContent.set(key, file);
          files.set(file, bytes);
        }
        response.body = file;
      }
      exchanges.push({
        request: {
          method: h.method,
          origin: originOf(scrub.text(asked.origin)),
          path: scrub.text(asked.pathname),
          ...(pairs.length ? { query } : {}),
          ...(Object.keys(headers).length ? { headers } : {}),
          ...(body !== undefined ? { body } : {})
        },
        response
      });
    }
    files.set(`${c.name}.json`, Buffer.from(`${JSON.stringify({ exchanges }, null, 2)}\n`, 'utf8'));
  }
  return files;
}

/** An origin as an address writes it (a default port left out), as the replay compares it; as given when it is none. */
const originOf = (o: string) => (URL.canParse(o) ? new URL(o).origin : o);

/** The records a capture changed from the baseline's project, by how, each by its external ID. */
function changesFrom(base: ProjectState, after: ProjectState) {
  const was = entriesOf(base);
  const now = entriesOf(after);
  const out = { created: [] as string[], updated: [] as string[], unpublished: [] as string[], removed: [] as string[] };
  for (const [id, e] of now) {
    const old = was.get(id);
    if (!old) out.created.push(id);
    else if (JSON.stringify(old) === JSON.stringify(e)) continue;
    else if (old.draft !== true && JSON.stringify({ ...old, draft: true }) === JSON.stringify(e)) out.unpublished.push(id);
    else out.updated.push(id);
  }
  for (const id of was.keys()) if (!now.has(id)) out.removed.push(id);
  return out;
}

/**
 * A draft of the set's manifest entry (tests/import-corpus/manifest.json `replays`): its settings, each address and
 * value scrubbed as its replies are, what its baseline made and the record `changed` changed, and what each variant
 * recorded did. A variant not recorded is left to be said: recorded later, or skipped with the reason the source has no
 * such shape.
 */
export function manifestDraft(
  path: string,
  opts: SourceSettings,
  captures: readonly RecordedCapture[],
  scrub: Scrubber,
  { replayed = false }: { replayed?: boolean } = {}
) {
  const base = captures[0];
  // A replayed capture's IDs are already the set's own: scrubbed again, a replacement could apply twice.
  const id = (x: string) => (replayed ? x : scrub.text(x));
  const ids = (xs: string[]) => xs.map(id).sort();
  const changed = captures.find((c) => c.name === 'changed');
  const changedIds = changed ? changesFrom(base.state, changed.state).updated : [];
  const variants: Record<string, unknown> = {};
  for (const v of ['repeat', 'empty', 'field-type', 'deleted']) {
    const c = captures.find((x) => x.name === v);
    if (!c) {
      variants[v] = { skip: 'Not recorded: record it, or say why the source has no such shape.' };
      continue;
    }
    if (!c.result.ok) {
      variants[v] = {
        replies: `${v}.json`,
        expect: { refused: id(c.result.message), ...(c.result.code ? { code: c.result.code } : {}) }
      };
      continue;
    }
    const d = changesFrom(base.state, c.state);
    const expect = Object.fromEntries(Object.entries(d).flatMap(([k, xs]) => (xs.length ? [[k, ids(xs)]] : [])));
    variants[v] = { replies: `${v}.json`, expect };
  }
  return {
    path,
    adapter: opts.adapter,
    config: scrub.json(opts.config),
    ...(opts.mapping ? { mapping: scrub.json(opts.mapping) } : {}),
    ...(opts.removal ? { removal: opts.removal } : {}),
    ...(opts.fields ? { fields: scrub.json(opts.fields) } : {}),
    expect: {
      entries: entriesOf(base.state).size,
      changed: !changed
        ? '(not recorded: record changed.json with one record changed)'
        : changedIds.length === 1
          ? id(changedIds[0])
          : `(changed.json changed ${changedIds.length} records: it must change one)`
    },
    variants
  };
}
