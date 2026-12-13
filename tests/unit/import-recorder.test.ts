/**
 * Recording a connected source's replies for the import corpus (#5607, scripts/import-corpus/): a stand-in for Ghost
 * on this computer, signed in with a key and read at the version the adapter pins, recorded through the app's own
 * sync, comes out with no key, no personal data, no address that expires and no picture the source sent, and replays
 * through the corpus harness (#5606) as the live source synced. The script that records a real account (record.ts) is run by hand, never here.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import type { CorpusReplay } from './helpers/import-corpus';
import { replayChecker } from './helpers/import-harness-replay';
import { ASKED, testNetwork } from './safe-fetch-harness';
import type { Fetch } from '../../src/main/sources/transport';
import { manifestDraft, recordSource, replySetFiles, type Heard } from '../../scripts/import-corpus/recorder';
import { pictureProblems, replySetProblems, scrubber } from '../../scripts/import-corpus/scrub';
import { sniff } from '../../src/main/safe-fetch/body';
import { replayProblems } from '../../scripts/import-corpus/verify';

/** A key with characters an address and a form encode, so each form it is sent in is one to find. */
const KEY = 'gh0st+key/with=chars&more';
const STAND_IN = 'https://blog.example.com';
/** A PNG's bytes, of one pixel, and another's, told apart. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const PNG_S3 = Buffer.concat([PNG, Buffer.from('s3')]);
/** Text with each character escaped as JSON may write it (a backslash, u and four hex digits), as a reply may send it. */
const escaped = (t: string) => [...t].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
const SIGNED = (origin: string) =>
  `${origin.replace('http://127.0.0.1', 'https://uploads.s3.amazonaws.com').replace(/:\d+$/, '')}/space/cover.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAEXAMPLEKEY%2F20261212%2Fus-west-2%2Fs3%2Faws4_request&X-Amz-Date=20261212T000000Z&X-Amz-Expires=3600&X-Amz-SignedHeaders=host&X-Amz-Signature=${'ab'.repeat(32)}`;

const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};

/**
 * Ghost's Content API, as a local install serves it: posts in pages of two, read with the key in the address and the
 * version in Accept-Version; their pictures on the site (one moved twice, its new address sending it compressed) and
 * one on S3, signed for an hour. A reply echoes the key it was asked with, as written, and encoded as an address
 * writes it and escaped in JSON; and an author's email address.
 */
async function ghostStandIn() {
  const titles = ['Boots and blisters', 'A wet walk', 'The ridge at dawn'];
  const asked: Array<{ key: string | null; version: string | undefined }> = [];
  const server = createServer((req: IncomingMessage, res) => {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const url = new URL(String(req.headers[ASKED] ?? `${origin}${req.url}`));
    if (url.pathname === '/ghost/api/content/posts/') {
      asked.push({ key: url.searchParams.get('key'), version: req.headers['accept-version'] as string | undefined });
      if (url.searchParams.get('key') !== KEY) return void res.writeHead(401).end();
      const page = Number(url.searchParams.get('page'));
      const posts = titles
        .map((title, i) => ({
          id: `6750a0c1e4b0a1b2c3d4e60${i}`,
          title,
          slug: title.toLowerCase().replace(/\W+/g, '-'),
          html: `<p>${title}, as walked.</p>`,
          feature_image: [`${origin}/content/images/old.png`, null, SIGNED(origin)][i],
          visibility: 'public',
          created_at: `2026-12-0${i + 1}T08:00:00.000Z`,
          updated_at: `2026-12-0${i + 1}T08:00:00.000Z`,
          published_at: `2026-12-0${i + 1}T08:00:00.000Z`,
          url: `${origin}/${title.toLowerCase().replace(/\W+/g, '-')}/`,
          tags: [],
          authors: [{ id: 'a1', name: 'Tomas Okafor', slug: 'tomas', email: 'owner@realmail.test', url: `${origin}/author/tomas/` }]
        }))
        .slice((page - 1) * 2, page * 2);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'set-cookie': 'session=private' });
      const next = `?key=${encodeURIComponent(KEY)}`;
      const text = JSON.stringify({
        posts,
        meta: { pagination: { page, limit: 2, pages: 2, total: 3 }, debug: `asked with key=${KEY}`, next }
      });
      return void res.end(text.replace(next, escaped(next)));
    }
    if (url.pathname === '/content/images/old.png') return void res.writeHead(301, { location: '/content/images/middle.png' }).end();
    if (url.pathname === '/content/images/middle.png')
      return void res.writeHead(307, { location: `${origin}/content/images/new.png` }).end();
    if (url.pathname === '/content/images/new.png')
      return void res.writeHead(200, { 'content-type': 'image/png', 'content-encoding': 'gzip' }).end(gzipSync(PNG));
    if (url.pathname === '/space/cover.png' && url.searchParams.has('X-Amz-Signature'))
      return void res.writeHead(200, { 'content-type': 'image/png' }).end(PNG_S3);
    res.writeHead(404).end();
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { origin: `http://127.0.0.1:${port}`, port, titles, asked };
}

const ghostSettings = (origin: string) => ({
  adapter: 'ghost',
  config: { url: origin, credentials: { token: { $secret: 'ghost-key' } } }
});

/** Records the stand-in's baseline, and changed with one post's title changed, into a folder of its own. */
async function recordGhost() {
  const ghost = await ghostStandIn();
  const settings = ghostSettings(ghost.origin);
  const recorded = await recordSource({
    ...settings,
    secrets: { 'ghost-key': KEY },
    captures: ['baseline', 'changed'],
    fetch: globalThis.fetch as unknown as Fetch,
    // Safe-fetch as the app's, every connection reaching the stand-in: its own pictures, and S3's.
    safeFetch: testNetwork({ port: ghost.port }).fetch,
    async before() {
      ghost.titles[1] = 'A wet walk, and a dry one';
    }
  });
  const scrub = scrubber({ secrets: { 'ghost-key': KEY }, replace: [[ghost.origin, STAND_IN]] });
  const dir = tempDir('recorded-set-');
  for (const [file, bytes] of await replySetFiles(recorded, scrub)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), bytes);
  }
  return { ghost, recorded, dir, scrub, draft: manifestDraft('ghost/recorded', settings, recorded, scrub) };
}

const capture = (dir: string, name: string) =>
  JSON.parse(readFileSync(join(dir, name), 'utf8')) as {
    exchanges: Array<{ request: Record<string, unknown>; response: { status: number; headers?: Record<string, string>; body?: string } }>;
  };

describe('recording a connected source’s replies', () => {
  it('records a local Ghost with no key, personal data or address that expires, and it replays through the corpus checks', async () => {
    const { ghost, recorded, dir, scrub, draft } = await recordGhost();
    // Signed in with the real key, at the pinned version.
    expect(new Set(ghost.asked.map((a) => a.key))).toEqual(new Set([KEY]));
    expect(new Set(ghost.asked.map((a) => a.version))).toEqual(new Set(['v5.0']));
    expect(recorded.map((c) => [c.name, c.result.ok && c.result.created, c.result.ok && c.result.updated])).toEqual([
      ['baseline', 3, 0],
      ['changed', 0, 1]
    ]);

    expect(replySetProblems(dir, { secrets: [KEY], personal: scrub.personal(), expiring: scrub.expiring() })).toEqual([]);
    const all = filesUnder(dir)
      .map((f) => readFileSync(join(dir, f), 'latin1'))
      .join('\n');
    for (const gone of [KEY, encodeURIComponent(KEY), '127.0.0.1', 'owner@realmail.test', 'session=private', 'X-Amz-', 'AKIAEXAMPLEKEY'])
      expect(all, gone).not.toContain(gone);

    const baseline = capture(dir, 'baseline.json');
    // The key as its placeholder, and the version the adapter pins, in the files.
    expect(baseline.exchanges[0].request).toMatchObject({
      method: 'GET',
      origin: STAND_IN,
      path: '/ghost/api/content/posts/',
      query: { key: '${secret:ghost-key}', page: '1' },
      headers: { 'accept-version': 'v5.0' }
    });
    // The moved picture as each request it took, each redirect to the next whole; the signed one without its signature.
    const said = (x: (typeof baseline.exchanges)[number]) =>
      `${x.response.status} ${String(x.request.origin)}${String(x.request.path)}${x.response.headers?.location ? ` -> ${x.response.headers.location}` : ''}`;
    const old = baseline.exchanges.findIndex((x) => String(x.request.path).endsWith('old.png'));
    expect(baseline.exchanges.slice(old, old + 3).map(said)).toEqual([
      `302 ${STAND_IN}/content/images/old.png -> ${STAND_IN}/content/images/middle.png`,
      `302 ${STAND_IN}/content/images/middle.png -> ${STAND_IN}/content/images/new.png`,
      `200 ${STAND_IN}/content/images/new.png`
    ]);
    expect(baseline.exchanges.map(said)).toContain('200 https://uploads.s3.amazonaws.com/space/cover.png');
    // Each picture saved as a placeholder of its kind, never the bytes the source sent; two pictures two placeholders.
    const saved = (end: string) =>
      readFileSync(join(dir, baseline.exchanges.find((x) => String(x.request.path).endsWith(end))!.response.body!));
    for (const end of ['new.png', 'cover.png']) {
      expect(sniff(saved(end)), end).toBe('png');
      expect(pictureProblems(saved(end)), end).toEqual([]);
    }
    expect(saved('new.png')).not.toEqual(PNG);
    expect(saved('new.png')).not.toEqual(saved('cover.png'));

    // The set replays as the live source synced, and passes the corpus harness's checks.
    expect(draft).toMatchObject({ config: { url: STAND_IN, credentials: { token: { $secret: 'ghost-key' } } } });
    expect(draft.expect).toEqual({ entries: 3, changed: '6750a0c1e4b0a1b2c3d4e601' });
    const replayed = await replayProblems(dir, draft, recorded);
    expect(replayed.problems).toEqual([]);
    expect(
      manifestDraft('ghost/recorded', ghostSettings(ghost.origin), replayed.replayed, scrubber({ secrets: {} }), { replayed: true }).expect
    ).toEqual(draft.expect);
    const checker = await replayChecker(draft as CorpusReplay, dir);
    try {
      await checker.checkSyncs();
      await checker.checkFault('cut-off');
    } finally {
      await checker.close();
    }
  });

  it('keeps a picture refused for its type as the reply it was, so the set replays the sync that left it out', async () => {
    // A local Ghost's SVG logo, a HEIC on GitHub, which sends it untyped, and one from Apache, which names no type for
    // it: each refused by its first bytes, which a sync takes neither of, and given no status by safe-fetch.
    const heic = Buffer.from('000000186674797068656963', 'hex');
    const posts: Array<{ image: string; type?: string; bytes: Buffer }> = [
      { image: '/content/images/logo.svg', type: 'image/svg+xml', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
      { image: '/pictures/packet-bean.heic', type: 'application/octet-stream', bytes: heic },
      { image: '/wp-content/uploads/packet-pea.heic', bytes: heic }
    ];
    const server = createServer((req: IncomingMessage, res) => {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const url = new URL(String(req.headers[ASKED] ?? `${origin}${req.url}`));
      if (url.pathname === '/ghost/api/content/posts/') {
        if (url.searchParams.get('key') !== KEY) return void res.writeHead(401).end();
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return void res.end(
          JSON.stringify({
            posts: posts.map((p, i) => ({
              id: `6750a0c1e4b0a1b2c3d4e61${i}`,
              title: `Post ${i}`,
              slug: `post-${i}`,
              html: '<p>Hello.</p>',
              feature_image: `${origin}${p.image}`,
              visibility: 'public',
              published_at: '2026-12-01T08:00:00.000Z',
              updated_at: '2026-12-01T08:00:00.000Z',
              tags: [],
              authors: []
            })),
            meta: { pagination: { page: 1, limit: 100, pages: 1, total: posts.length } }
          })
        );
      }
      const p = posts.find((x) => x.image === url.pathname);
      if (p) return void res.writeHead(200, p.type ? { 'content-type': p.type } : {}).end(p.bytes);
      res.writeHead(404).end();
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const settings = ghostSettings(`http://127.0.0.1:${port}`);
    const recorded = await recordSource({
      ...settings,
      secrets: { 'ghost-key': KEY },
      captures: ['baseline'],
      fetch: globalThis.fetch as unknown as Fetch,
      safeFetch: testNetwork({ port }).fetch
    });
    expect(recorded[0].result).toMatchObject({ ok: true, created: 3 });
    const scrub = scrubber({ secrets: { 'ghost-key': KEY }, replace: [[`http://127.0.0.1:${port}`, STAND_IN]] });
    const dir = tempDir('refused-pictures-');
    for (const [file, bytes] of await replySetFiles(recorded, scrub)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), bytes);
    }
    // Each asked once and answered with its type, or none where it was sent none, and no body, since none of it was used.
    const pictures = capture(dir, 'baseline.json').exchanges.filter((x) => String(x.request.path) !== '/ghost/api/content/posts/');
    expect(pictures.map((x) => [x.request.path, x.response])).toEqual(
      posts.map((p) => [p.image, p.type ? { status: 200, headers: { 'content-type': p.type } } : { status: 200 }])
    );
    const draft = manifestDraft('ghost/refused', settings, recorded, scrub);
    expect((await replayProblems(dir, draft, recorded)).problems).toEqual([]);
  });

  it('writes a relative redirect to a signed address whole and unsigned, the request it leads to the same', async () => {
    const heard: Heard[] = [
      {
        method: 'GET',
        url: 'https://api.example.com/v1/file',
        headers: { authorization: `Bearer ${KEY}`, 'notion-version': '2026-03-11', 'user-agent': 'x' },
        status: 302,
        responseHeaders: { location: `/files/a.png?${SIGNED('http://127.0.0.1:1').split('?')[1]}`, server: 'private' },
        bytes: Buffer.alloc(0)
      },
      {
        method: 'GET',
        url: `https://api.example.com/files/a.png?${SIGNED('http://127.0.0.1:1').split('?')[1]}`,
        headers: {},
        status: 200,
        responseHeaders: { 'content-type': 'image/png' },
        bytes: PNG
      }
    ];
    const files = await replySetFiles(
      [{ name: 'baseline', heard, result: { ok: true } as never, state: {} as never }],
      scrubber({ secrets: { token: KEY } })
    );
    const c = JSON.parse(files.get('baseline.json')!.toString('utf8')) as ReturnType<typeof capture>;
    expect(c.exchanges[0].request.headers).toEqual({ authorization: 'Bearer ${secret:token}', 'notion-version': '2026-03-11' });
    expect(c.exchanges[0].response.headers).toEqual({ location: 'https://api.example.com/files/a.png' });
    expect(c.exchanges[1].request).toMatchObject({ origin: 'https://api.example.com', path: '/files/a.png' });
    expect(c.exchanges[1].request.query).toBeUndefined();
  });

  it('writes an encoded key as its placeholder plainly, an origin as an address writes it, and a feed as UTF-8 XML', async () => {
    const feed = `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><author><email>rose@realmail.test</email></author><link href="https://ghost.local/feed?key=${encodeURIComponent(KEY).replace(/&/g, '&amp;')}"/></feed>`;
    const heard: Heard[] = [
      {
        method: 'GET',
        url: `https://ghost.local/feed?key=${encodeURIComponent(KEY)}`,
        headers: {},
        status: 302,
        responseHeaders: { location: `/atom.xml?key=${encodeURIComponent(KEY)}` },
        bytes: Buffer.from('<html>Moved</html>')
      },
      {
        method: 'GET',
        url: `https://ghost.local/atom.xml?key=${encodeURIComponent(KEY)}`,
        headers: {},
        status: 200,
        responseHeaders: { 'content-type': 'application/atom+xml; charset=UTF-8' },
        bytes: Buffer.from(feed)
      },
      // An error page no reader reads, and a JSON error one does (transport.ts reads a 400's).
      {
        method: 'GET',
        url: 'https://ghost.local/gone',
        headers: {},
        status: 404,
        responseHeaders: { 'content-type': 'text/html' },
        bytes: Buffer.from('<h1>Not found</h1>')
      },
      {
        method: 'GET',
        url: 'https://ghost.local/bad',
        headers: {},
        status: 400,
        responseHeaders: { 'content-type': 'application/json' },
        bytes: Buffer.from('{"error":"bad","by":"rose@realmail.test"}')
      }
    ];
    const files = await replySetFiles(
      [{ name: 'baseline', heard, result: { ok: true } as never, state: {} as never }],
      // The source's address named with its default port, as a request's origin never writes it.
      scrubber({ secrets: { 'feed-key': KEY }, replace: [['https://ghost.local:443', 'https://blog.example.com:443']] })
    );
    const c = JSON.parse(files.get('baseline.json')!.toString('utf8')) as ReturnType<typeof capture>;
    // Filled in by the replay as written: an encoded placeholder never would be.
    expect(c.exchanges[0].response).toEqual({
      status: 302,
      headers: { location: 'https://blog.example.com/atom.xml?key=${secret:feed-key}' }
    });
    expect(c.exchanges.map((x) => x.request.origin)).toEqual(Array(4).fill('https://blog.example.com'));
    expect(c.exchanges[1].request.query).toEqual({ key: '${secret:feed-key}' });
    expect(c.exchanges[1].response.body).toBe('bodies/baseline-2.xml');
    expect(files.get('bodies/baseline-2.xml')!.toString('utf8')).toBe(
      '<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><author><email>person-1@example.com</email></author><link href="https://blog.example.com/feed?key=${secret:feed-key}"/></feed>'
    );
    expect(c.exchanges[2].response).toEqual({ status: 404, headers: { 'content-type': 'text/html' } });
    expect(JSON.parse(files.get(c.exchanges[3].response.body!)!.toString('utf8'))).toEqual({ error: 'bad', by: 'person-1@example.com' });
  });

  it('refuses a recording that holds a reply a set does not keep, with each reason', async () => {
    const utf16 = (t: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, 'utf16le')]);
    const reply = (path: string, type: string, bytes: Buffer, extra: Partial<Heard> = {}): Heard => ({
      method: 'GET',
      url: `https://cms.example.com${path}`,
      headers: {},
      status: 200,
      responseHeaders: type ? { 'content-type': type } : {},
      bytes,
      ...extra
    });
    const heard: Heard[] = [
      reply('/sheet.csv', 'application/octet-stream', utf16('title,by\nRose,rose@realmail.test\n')),
      reply('/who.json', 'application/json', utf16('{"by":"rose@realmail.test"}')),
      reply('/latin.json', 'application/json; charset=windows-1252', Buffer.from('{"by":"Ren\xe9"}', 'latin1')),
      reply('/page', 'text/html', Buffer.from('<p>Hi</p>')),
      reply('/old.xml', 'application/rss+xml', Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><rss/>')),
      reply('/bom.json', 'application/json', Buffer.from('﻿{"a":1}')),
      reply('/plain', '', Buffer.from('just text')),
      reply('/photo.heic', 'image/heic', Buffer.from('000000186674797068656963000000006d696631', 'hex')),
      reply('/query', 'application/json', Buffer.from('{"results":[]}'), { method: 'POST', body: 'a=1&b=2' }),
      // A JSON error the transport reads, though it is not UTF-8: refused, never dropped unseen.
      reply('/bad', 'application/json', Buffer.from('{"code":"validation_error","message":"Ren\xe9"}', 'latin1'), { status: 400 }),
      // A feed sent as a page, which the feed reader reads all the same: kept, so not among the reasons.
      reply('/rss', 'text/html; charset=utf-8', Buffer.from('<?xml version="1.0"?>\n<rss version="2.0"><channel/></rss>'))
    ];
    await expect(
      replySetFiles([{ name: 'baseline', heard, result: { ok: true } as never, state: {} as never }], scrubber({ secrets: {} }))
    ).rejects.toThrow(
      // The whole message, so no reply beyond these is refused.
      new Error(
        [
          'The recording holds replies a set does not keep, so nothing was written:',
          '- baseline’s request 1 (GET /sheet.csv) is answered with a body that is not UTF-8 text with no byte order mark',
          '- baseline’s request 2 (GET /who.json) is answered with a body that is not UTF-8 text with no byte order mark',
          '- baseline’s request 3 (GET /latin.json) is answered with text in windows-1252, where the recorder keeps UTF-8 alone',
          '- baseline’s request 4 (GET /page) is answered with a text/html reply, where the recorder keeps JSON, XML and pictures',
          '- baseline’s request 5 (GET /old.xml) is answered with XML that declares ISO-8859-1, where the recorder keeps UTF-8 alone',
          '- baseline’s request 6 (GET /bom.json) is answered with a body that is not UTF-8 text with no byte order mark',
          '- baseline’s request 7 (GET /plain) is answered with an untyped reply, where the recorder keeps JSON, XML and pictures',
          '- baseline’s request 8 (GET /photo.heic) is answered with a heic picture, which a sync never takes',
          '- baseline’s request 9 (POST /query) posts a body that is not JSON',
          '- baseline’s request 10 (GET /bad) is answered with a body that is not UTF-8 text with no byte order mark'
        ].join('\n')
      )
    );
  });

  it('keeps each picture as a placeholder of its kind: one for each picture the source sent, the same wherever it is sent again', async () => {
    const { default: sharp } = await import('sharp');
    const picture = (r: number, kind: 'png' | 'jpeg') =>
      sharp({ create: { width: 8, height: 8, channels: 3, background: { r, g: 0, b: 0 } } })
        .toFormat(kind)
        .withMetadata({ exif: { IFD0: { Artist: 'owner@realmail.test' } } })
        .toBuffer();
    const [a, b, c] = await Promise.all([picture(10, 'png'), picture(200, 'png'), picture(10, 'jpeg')]);
    const get = (path: string, bytes: Buffer, type: string): Heard => ({
      method: 'GET',
      url: `https://cms.example.com${path}`,
      headers: {},
      status: 200,
      // A picture by its bytes, whatever it is labelled.
      responseHeaders: { 'content-type': type },
      bytes
    });
    const files = await replySetFiles(
      [
        {
          name: 'baseline',
          heard: [get('/a.png', a, 'image/png'), get('/b.png', b, 'image/png'), get('/c.jpg', c, 'application/octet-stream')],
          result: { ok: true } as never,
          state: {} as never
        },
        { name: 'changed', heard: [get('/a.png', a, 'image/png')], result: { ok: true } as never, state: {} as never }
      ],
      scrubber({ secrets: {} })
    );
    const bodyOf = (name: string, i: number) =>
      (JSON.parse(files.get(`${name}.json`)!.toString('utf8')) as ReturnType<typeof capture>).exchanges[i].response.body!;
    expect([bodyOf('baseline', 0), bodyOf('baseline', 1), bodyOf('baseline', 2), bodyOf('changed', 0)]).toEqual([
      'bodies/baseline-1.png',
      'bodies/baseline-2.png',
      'bodies/baseline-3.jpg',
      'bodies/baseline-1.png'
    ]);
    const saved = ['bodies/baseline-1.png', 'bodies/baseline-2.png', 'bodies/baseline-3.jpg'].map((f) => files.get(f)!);
    expect(saved.map(sniff)).toEqual(['png', 'png', 'jpeg']);
    for (const p of saved) expect(pictureProblems(p)).toEqual([]);
    expect(new Set(saved.map((p) => p.toString('base64'))).size).toBe(3);
    // Two pixels square: a placeholder holds nothing of what the source sent.
    for (const p of saved) expect(await sharp(p).metadata()).toMatchObject({ width: 2, height: 2 });
    expect(saved.some((p) => p.equals(a) || p.equals(b) || p.equals(c))).toBe(false);
  });

  it('writes over a source read below its site’s root, path and all, in the address each request asked', () => {
    // A WordPress site in a folder of a local server: asked at the folder and the paths under it.
    const scrub = scrubber({ secrets: {}, replace: [['http://localhost/hillside-seed', STAND_IN]] });
    expect(scrub.url('http://localhost/hillside-seed/wp-json/wp/v2/posts?per_page=100&page=1')).toBe(
      `${STAND_IN}/wp-json/wp/v2/posts?per_page=100&page=1`
    );
    expect(scrub.url('http://localhost/hillside-seed')).toBe(STAND_IN);
    expect(scrub.url('http://localhost/hillside-seed?rest_route=/')).toBe(`${STAND_IN}?rest_route=/`);
    // Only where it starts the address, and only as a whole: another folder, or one that starts the same, is left.
    expect(scrub.url('http://localhost/hillside-seedling/a.png')).toBe('http://localhost/hillside-seedling/a.png');
    // A replaced address given with a trailing slash, on either side, or as an address would not write it.
    for (const [from, to] of [
      ['http://localhost/hillside-seed/', `${STAND_IN}/`],
      ['http://localhost/hillside-seed/', STAND_IN],
      ['http://LOCALHOST:80/hillside-seed', STAND_IN]
    ]) {
      const other = scrubber({ secrets: {}, replace: [[from, to]] });
      expect(other.url('http://localhost/hillside-seed/wp-json/wp/v2/posts')).toBe(`${STAND_IN}/wp-json/wp/v2/posts`);
      expect(other.url('http://localhost/hillside-seed#top')).toBe(`${STAND_IN}#top`);
    }
    // A bare origin is left to the text pass on the request's origin, so a stand-in that starts with it is written once.
    const bare = scrubber({ secrets: {}, replace: [['https://cms.example.com', 'https://cms.example.com.test']] });
    const asked = new URL(bare.url('https://cms.example.com/posts/'));
    expect(bare.text(asked.origin)).toBe('https://cms.example.com.test');
    expect(scrub.url('https://cdn.example.com/?from=http://localhost/hillside-seed/')).toBe(
      'https://cdn.example.com/?from=http://localhost/hillside-seed/'
    );
  });

  it('writes each replacement once, never over text another wrote', () => {
    // The source's address with its default port, and as an address writes it: each the stand-in, once.
    const scrub = scrubber({ secrets: {}, replace: [['https://cms.example.com:443', 'https://cms.example.com.test']] });
    expect(scrub.text('https://cms.example.com:443/a https://cms.example.com/b')).toBe(
      'https://cms.example.com.test/a https://cms.example.com.test/b'
    );
    expect(scrub.json({ url: 'https://cms.example.com:443' })).toEqual({ url: 'https://cms.example.com.test' });
    // One rule's stand-in is another's `from`: each text is written once, by the rule that found it.
    const chained = scrubber({
      secrets: {},
      replace: [
        ['alpha.test', 'beta.test'],
        ['beta.test', 'gamma.test']
      ]
    });
    expect(chained.text('alpha.test and beta.test')).toBe('beta.test and gamma.test');
    // A longer name that is no word here leaves a shorter one that is; an escaped accent continues a name.
    const names = scrubber({ secrets: {}, personal: ['Rose', 'Rose Hall'] });
    expect(names.text('credit=Rose%20Hall%C3%A9 by=Rose%CC%81 to=Rose Hall, Rose2')).toBe(
      'credit=Person-1%20Hall%C3%A9 by=Rose%CC%81 to=Person-2, Rose2'
    );
    // An escaped space or apostrophe ends a word; an escaped letter (`é`) is part of one.
    expect(
      scrubber({ secrets: {}, personal: ['Rose'] }).text(
        'Rosemary by Primrose ?who=Mrs%20Rose&in=Caf%C3%A9Rose&as=Rose%C3%A9&of=Rose%E2%80%99s'
      )
    ).toBe('Rosemary by Primrose ?who=Mrs%20Person-1&in=Caf%C3%A9Rose&as=Rose%C3%A9&of=Person-1%E2%80%99s');
    // An escape that is no UTF-8 (Latin-1's `é`) continues a name too.
    expect(names.text('in=Rose%E9 at=Rose%20')).toBe('in=Rose%E9 at=Person-1%20');
    // A name as short as three letters, discovered as a user's; a number given as personal, where a reply holds it as one.
    const short = scrubber({ secrets: {}, personal: ['17'] });
    short.discover({ object: 'user', id: '9a8b7c6d-1111-4222-8333-444455556666', name: 'Mia' });
    expect(short.json({ by: 'Mia', in: 'Miami', author: 17, title: 'Post 17', who: '17' })).toEqual({
      by: 'Person-3',
      in: 'Miami',
      author: 900001,
      title: 'Post 17',
      who: '900001'
    });
    // A key written with an escape in lower case, and a form's `+` for its space.
    expect(scrubber({ secrets: { k: 'Ab+C D' } }).text('submitted=Ab%2bC+D')).toBe('submitted=${secret:k}');
    // An Airtable attachment by its ID, the same however Airtable signs it; its sizes' addresses by theirs.
    const renewed = scrubber({ secrets: {} });
    const signed = (n: number) => `https://v5.airtableusercontent.com/v3/u/1/${n}/sig${n}/photo.png`;
    const attachmentOf = (n: number) => ({
      id: 'attAbc123',
      url: signed(n),
      filename: 'photo.png',
      thumbnails: { large: { url: signed(n + 10) } }
    });
    renewed.discover(attachmentOf(1));
    renewed.discover(attachmentOf(2));
    expect(renewed.json(attachmentOf(1))).toEqual(renewed.json(attachmentOf(2)));
    expect(renewed.json(attachmentOf(2))).toMatchObject({
      url: 'https://signed-files.example.com/attAbc123/photo.png',
      thumbnails: { large: { url: 'https://signed-files.example.com/attAbc123/large/photo.png' } }
    });
    expect(renewed.url(signed(2))).toBe('https://signed-files.example.com/attAbc123/photo.png');
    expect(renewed.text(`see ${signed(2)} and more`)).toBe('see https://signed-files.example.com/attAbc123/photo.png and more');
    // One Airtable signs that no reply names: its query taken with it, the markup around it kept.
    const direct = 'https://v5.airtableusercontent.com/v3/u/1/9/sig9/photo.png';
    expect(renewed.text(`${direct}?width=640&height=480`)).toBe(renewed.url(`${direct}?width=640&height=480`));
    // A feed's ampersand written as a number is part of its query.
    expect(renewed.text(`${direct}?width=640&#38;height=480`)).toBe(renewed.url(`${direct}?width=640&height=480`));
    // One written into a picture proxy's query (#5650): the proxy's own parameters after it are kept, as written.
    const standIn = renewed.url(direct);
    expect(renewed.text(`https://proxy.example.com/?url=${direct}&width=640`)).toBe(`https://proxy.example.com/?url=${standIn}&width=640`);
    expect(renewed.text(`<img src="https://proxy.example.com/?w=2&amp;url=${direct}&amp;width=640#top">`)).toBe(
      `<img src="https://proxy.example.com/?w=2&amp;url=${standIn}&amp;width=640#top">`
    );
    expect(renewed.text(`https://proxy.example.com/?url=${direct}?v=1&width=640`)).toBe(
      `https://proxy.example.com/?url=${standIn}&width=640`
    );
    // Two in one query each stand in by its own path; a feed's ampersand by number ends one as well.
    const other = 'https://v5.airtableusercontent.com/v3/u/1/8/sig8/photo.png';
    expect(renewed.text(`//proxy.example.com/?a=${direct}&b=${other}&#38;width=640`)).toBe(
      `//proxy.example.com/?a=${standIn}&b=${renewed.url(other)}&#38;width=640`
    );
    // A secret's placeholder earlier in the proxy's query ends nothing, however long its name.
    const longName = `proxy_${'k'.repeat(200)}`;
    const keyed = scrubber({ secrets: { proxy: 'proxy-key-1234', [longName]: 'other-key-5678' } });
    expect(keyed.text(`https://proxy.example.com/?key=proxy-key-1234&url=${direct}&width=640`)).toBe(
      `https://proxy.example.com/?key=\${secret:proxy}&url=${standIn}&width=640`
    );
    expect(keyed.text(`https://proxy.example.com/?key=other-key-5678&url=${direct}&width=640`)).toBe(
      `https://proxy.example.com/?key=\${secret:${longName}}&url=${standIn}&width=640`
    );
    // The proxy's fragment is its own; an ampersand by number before the value is a separator; a comma in its query
    // is read through.
    expect(renewed.text(`https://proxy.example.com/?url=${direct}#top`)).toBe(`https://proxy.example.com/?url=${standIn}#top`);
    expect(renewed.text(`https://proxy.example.com/?w=2&#38;url=${direct}&width=640`)).toBe(
      `https://proxy.example.com/?w=2&#38;url=${standIn}&width=640`
    );
    expect(renewed.text(`https://proxy.example.com/?w=2&#x26;url=${direct}&amp;width=640`)).toBe(
      `https://proxy.example.com/?w=2&#x26;url=${standIn}&amp;width=640`
    );
    expect(renewed.text(`https://proxy.example.com/?w=2&image_url=${direct}&fit-mode=cover`)).toBe(
      `https://proxy.example.com/?w=2&image_url=${standIn}&fit-mode=cover`
    );
    expect(renewed.text(`https://proxy.example.com/?crop=10,20&url=${direct}&width=640`)).toBe(
      `https://proxy.example.com/?crop=10,20&url=${standIn}&width=640`
    );
    // An attribute that is no address's query takes it whole, its query with it, and so does one after an escaped
    // quote or space that ends another address before it; an ampersand written by number with a leading zero, as
    // WordPress writes one, is part of its query.
    expect(renewed.text(`<img src=${direct}?w=1&h=2>`)).toBe(`<img src=${standIn}>`);
    expect(renewed.text(`&quot;https://example.com/?q=1&quot;&nbsp;image=${direct}?w=1&grant=opaque`)).toBe(
      `&quot;https://example.com/?q=1&quot;&nbsp;image=${standIn}`
    );
    expect(renewed.text(`<p>https://example.com/?q=1&nbsp;image=${direct}?w=1&grant=opaque</p>`)).toBe(
      `<p>https://example.com/?q=1&nbsp;image=${standIn}</p>`
    );
    expect(renewed.text(`<p>https://example.org/?q=1&emsp;image=${direct}?w=1&grant=opaque</p>`)).toBe(
      `<p>https://example.org/?q=1&emsp;image=${standIn}</p>`
    );
    // Nor after another reference that ends the read back, whatever comes before it.
    expect(renewed.text(`<p>https://example.org/#s&copy;https://other.example.com/?q=1&nbsp!image=${direct}?w=1&grant=opaque</p>`)).toBe(
      `<p>https://example.org/#s&copy;https://other.example.com/?q=1&nbsp!image=${standIn}</p>`
    );
    // Nor after a reference escaped twice or without its semicolon, nor on an address no parser reads, nor after a
    // parameter's name.
    for (const before of [
      'https://example.org/?q=1&nbsp!image=',
      'https://example.org/?q=1&amp;nbsp;image=',
      'https://example.org/#s&#38;quot;https://other.example.com/?image=',
      'https://example.org:bad/?q=1&image=',
      'label=https://example.org/?image='
    ])
      expect(renewed.text(`<p>${before}${direct}?w=1&grant=opaque</p>`), before).toBe(`<p>${before}${standIn}</p>`);
    // In a feed's escaped markup, the escaped quote starts the proxy's address; so does an apostrophe's.
    expect(renewed.text(`&lt;img src=&quot;https://proxy.example.com/?url=${direct}&amp;width=640&quot;&gt;`)).toBe(
      `&lt;img src=&quot;https://proxy.example.com/?url=${standIn}&amp;width=640&quot;&gt;`
    );
    expect(renewed.text(`&lt;img src=&apos;https://proxy.example.com/?w=2&#038;url=${direct}&#038;width=640&apos;&gt;`)).toBe(
      `&lt;img src=&apos;https://proxy.example.com/?w=2&#038;url=${standIn}&#038;width=640&apos;&gt;`
    );
    expect(renewed.text(`${direct}?w=1&#038;h=2`)).toBe(standIn);
    // Nor is one after a parameter of no address written whole, or after a `?` in another address's fragment.
    expect(renewed.text(`route=/help?mode=1,image=${direct}?w=1&grant=opaque`)).toBe(`route=/help?mode=1,image=${standIn}`);
    expect(renewed.text(`https://example.com/path#section?image=${direct}?w=1&grant=opaque`)).toBe(
      `https://example.com/path#section?image=${standIn}`
    );
    // The reply's address asks what the recorded request was asked: the same parameters in order, the stand-in among them.
    const proxied = `https://proxy.example.com/?url=${direct}&width=640&width=320`;
    const asked = [...new URL(renewed.url(proxied)).searchParams].map(([k, v]) => [renewed.text(k), renewed.text(v)]);
    expect([...new URL(renewed.text(proxied)).searchParams]).toEqual(asked);
    expect(asked).toEqual([
      ['url', standIn],
      ['width', '640'],
      ['width', '320']
    ]);
    expect(renewed.text(`&lt;img src=&quot;${direct}&quot;&gt;`)).toMatch(
      /^&lt;img src=&quot;https:\/\/signed-files\.example\.com\/[0-9a-f]{16}\/photo\.png&quot;&gt;$/
    );
    // An address a reply says expires, written again elsewhere with a query that is no signature's.
    const notion = scrubber({ secrets: {} });
    notion.discover({ file: { url: 'https://files.example/c.png?ticket=temporary', expiry_time: '2026-12-12T01:00:00.000Z' } });
    notion.discover({ file: { url: 'https://files.example/d.png?ticket=temporary&download=1', expiry_time: '2026-12-12T01:00:00.000Z' } });
    // In a page too, its ampersand escaped.
    expect(notion.text('<a href="https://files.example/d.png?ticket=temporary&amp;download=1">')).toMatch(
      /^<a href="https:\/\/signed-files\.example\.com\/[0-9a-f]{16}\/d\.png">$/
    );
    expect(notion.text('see https://files.example/c.png?ticket=temporary')).toMatch(
      /^see https:\/\/signed-files\.example\.com\/[0-9a-f]{16}\/c\.png$/
    );
    // A secret too short to find in what a source sends is refused, never passed unseen.
    expect(() => scrubber({ secrets: { pin: '739' } })).toThrow(/shorter than 4/);
    // An Airtable address that expires, encoded in a link's parameter, as one that does not.
    const attachment = 'https://v5.airtableusercontent.com/v3/u/1/abc/def/photo.png';
    const link = `https://viewer.example.com/?file=${encodeURIComponent(attachment)}`;
    expect(scrub.text(link)).toBe(`https://viewer.example.com/?file=${encodeURIComponent('https://airtableusercontent.com/')}`);
  });

  it('drafts a replayed set’s IDs as they replayed, never written over again', () => {
    const state = (ids: Record<string, string>) =>
      ({
        collections: {
          posts: { entries: Object.fromEntries(Object.entries(ids).map(([id, title]) => [id, { title, source: { externalId: id } }])) }
        }
      }) as never;
    const captures = [
      { name: 'baseline', heard: [], result: { ok: true } as never, state: state({ 'fixture-news-item': 'A' }) },
      { name: 'changed', heard: [], result: { ok: true } as never, state: state({ 'fixture-news-item': 'B' }) },
      { name: 'deleted', heard: [], result: { ok: false, code: 'X', message: 'fixture-news-item is gone' } as never, state: state({}) }
    ];
    const scrub = scrubber({ secrets: {}, replace: [['news', 'fixture-news']] });
    const settings = { adapter: 'feed', config: { url: 'https://news.example.com/feed' } };
    const replayedDraft = manifestDraft('feed/x', settings, captures, scrub, { replayed: true });
    expect(replayedDraft.expect.changed).toBe('fixture-news-item');
    expect(replayedDraft.variants.deleted).toEqual({
      replies: 'deleted.json',
      expect: { refused: 'fixture-news-item is gone', code: 'X' }
    });
    expect(manifestDraft('feed/x', settings, captures, scrub).expect.changed).toBe('fixture-fixture-news-item');
  });

  it('writes Notion’s users and an upload a reply says expires as stand-ins, the same in every reply and request', async () => {
    const upload = 'https://files.notion-static.example/secure/cover.png?token=opaque-signature-value&expires=1765500000';
    const user = { object: 'user', id: '9a8b7c6d-1111-4222-8333-444455556666', name: 'Greg', person: { email: 'greg@realmail.test' } };
    const page = (title: string) => ({
      object: 'page',
      created_by: user,
      cover: { type: 'file', file: { url: upload, expiry_time: '2026-12-12T01:00:00.000Z' } },
      properties: {
        Name: { title: [{ plain_text: `${title} by greg@realmail.test` }] },
        // An email address named only in words, and a user named by ID before the reply that says who they are.
        Notes: { rich_text: [{ plain_text: 'Ask editor@realmail.test, or 7f6e5d4c-aaaa-4bbb-8ccc-ddddeeeeffff.' }] },
        // The upload's address copied into HTML, its ampersands written by number.
        Embed: { rich_text: [{ plain_text: `<img src="${upload.replace(/&/g, '&#38;')}">` }] }
      },
      ...(title === 'Two' ? { last_edited_by: { object: 'user', id: '7f6e5d4c-aaaa-4bbb-8ccc-ddddeeeeffff' } } : {}),
      workspace_name: 'Greg’s workspace'
    });
    const reply = (title: string): Heard => ({
      method: 'POST',
      url: 'https://api.notion.com/v1/data_sources/x/query',
      headers: { authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ page_size: 100, filter: { email: 'greg@realmail.test' } }),
      status: 200,
      responseHeaders: { 'content-type': 'application/json' },
      bytes: Buffer.from(JSON.stringify({ results: [page(title)] }))
    });
    const picture: Heard = {
      method: 'GET',
      url: upload,
      headers: {},
      status: 200,
      responseHeaders: { 'content-type': 'image/png' },
      bytes: PNG
    };
    const scrub = scrubber({ secrets: { 'notion-token': KEY } });
    const files = await replySetFiles(
      [
        { name: 'baseline', heard: [reply('One'), picture], result: { ok: true } as never, state: {} as never },
        { name: 'changed', heard: [reply('Two')], result: { ok: true } as never, state: {} as never }
      ],
      scrub
    );
    expect(scrub.expiring()).toEqual([upload]);
    const text = [...files.values()].map((b) => b.toString('latin1')).join('\n');
    for (const gone of [
      KEY,
      'greg@realmail.test',
      'editor@realmail.test',
      '9a8b7c6d-1111-4222-8333-444455556666',
      '7f6e5d4c-aaaa-4bbb-8ccc-ddddeeeeffff',
      '"Greg"',
      'opaque-signature-value'
    ])
      expect(text, gone).not.toContain(gone);
    const body = (name: string) => JSON.parse(files.get(name)!.toString('utf8')) as { results: Array<ReturnType<typeof page>> };
    const one = body('bodies/baseline-1.json').results[0];
    const two = body('bodies/changed-1.json').results[0];
    expect(one.created_by).toEqual(two.created_by);
    expect(one.created_by).toEqual({
      object: 'user',
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Person-2',
      person: { email: 'person-3@example.com' }
    });
    // Neither its host nor its path (which holds a workspace's ID on Notion's own), and nothing that signs it.
    expect(one.cover.file.url).toMatch(/^https:\/\/signed-files\.example\.com\/[0-9a-f]{16}\/cover\.png$/);
    const [, coverId] = /\/([0-9a-f]{16})\//.exec(one.cover.file.url as string)!;
    expect(one.workspace_name).toMatch(/^Person-\d+$/);
    expect(one.properties.Notes.rich_text[0].plain_text).toMatch(/^Ask person-\d+@example\.com, or 00000000-0000-4000-8000-0{10}\d\d\.$/);
    expect(two.properties.Notes).toEqual(one.properties.Notes);
    expect(one.properties.Embed.rich_text[0].plain_text).toBe(`<img src="${one.cover.file.url as string}">`);
    const baseline = JSON.parse(files.get('baseline.json')!.toString('utf8')) as ReturnType<typeof capture>;
    expect(baseline.exchanges[1].request).toEqual({
      method: 'GET',
      origin: 'https://signed-files.example.com',
      path: `/${coverId}/cover.png`
    });
    expect(baseline.exchanges[0].request.body).toEqual({ page_size: 100, filter: { email: 'person-3@example.com' } });
  });
});

describe('a set of replies safe to commit', () => {
  it('is refused when it holds the key it was recorded with, an address that expires, or anything but UTF-8 text and placeholders', async () => {
    const dir = tempDir('unsafe-set-');
    const write = (file: string, v: unknown) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v));
    };
    write('bodies/escaped.json', `{"note":"${[...KEY].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')}"}`);
    write('bodies/feed.xml', `<img src="${SIGNED('http://127.0.0.1:1')}">`);
    write('bodies/echo.json', `{"next":"${escaped(`?key=${encodeURIComponent(KEY)}`)}"}`);
    write('bodies/who.json', { author: 'someone@realmail.test' });
    write('bodies/post.json', {
      content: `<a href="https://files.example.com/report?access_token=live-token-value">r</a><img src="https://images.example.com/fetch/${encodeURIComponent(SIGNED('https://x'))}">`
    });
    const att = 'https://v5.airtableusercontent.com/v3/u/1/abc/def/photo.png';
    const viewer = `https://viewer.example.com/?file=${encodeURIComponent(att)}`;
    const preview = `https://preview.example.com/?return=${encodeURIComponent(viewer)}`;
    const tracked = `https://t.example.com/?to=${encodeURIComponent(preview)}`;
    write('bodies/page.html', '<a href="https://files.example.com/report?access_token=&#97;bc-private">Download</a>');
    // A password behind an apostrophe's reference; a signed address in a picture's metadata.
    write('bodies/quoted.html', "<a href='https://files.example.com/report?password=&#39;bc-private'>r</a>");
    // A placeholder in a single-quoted attribute is one.
    write('bodies/feed-quoted.xml', "<media:thumbnail url='https://cdn.example.com/photo?token=${secret:feed}'/>");
    // A signed address and an account's email in a PNG's compressed metadata.
    const meta = Buffer.from(`Source ${SIGNED('https://x')} by owner@realmail.test`, 'latin1');
    write(
      'bodies/meta.png',
      Buffer.concat([
        PNG.subarray(0, 8),
        pngChunk('IHDR', Buffer.alloc(13)),
        pngChunk('zTXt', Buffer.concat([Buffer.from('Source\u0000\u0000', 'latin1'), deflateSync(meta)]))
      ])
    );
    // A token behind two apostrophes; a workspace's owner at an example address, which is a stand-in.
    write('bodies/doubled.html', `<a href="https://files.example.com/report?token=''sample-value">r</a>`);
    write('bodies/workspace.json', { owner_email: 'editor@news.example.org' });
    // An account's email in a JPEG's comment.
    write(
      'bodies/photo.jpg',
      Buffer.concat([Buffer.from('ffd8fffe0018', 'hex'), Buffer.from('by owner@realmail.test', 'latin1'), Buffer.from('ffd9', 'hex')])
    );
    // A user left as the account's own, which no email gives away.
    write('bodies/users.json', { results: [{ object: 'user', id: '9a8b7c6d-1111-4222-8333-444455556666', name: 'Mia' }] });
    write('bodies/cover.png', Buffer.concat([PNG, Buffer.from(`tEXtSource\u0000${SIGNED('https://x')}`, 'latin1')]));
    write('bodies/latin.html', `https://files.example.com/fetch/%E9${[...KEY].map((c) => `%${c.charCodeAt(0).toString(16)}`).join('')}`);
    // The app's own stand-in for an encoded Airtable address, the link's next parameter after it: nothing that expires.
    write('bodies/viewer.html', `https://viewer.example.com/?file=${encodeURIComponent('https://airtableusercontent.com/')}&mode=preview`);
    write('bodies/tracked.html', `<a href="https://out.example.com/?u=${encodeURIComponent(tracked)}">`);
    write(
      'bodies/link.html',
      `<a href="https://viewer.example.com/?file=${encodeURIComponent('https://v5.airtableusercontent.com/v3/u/1/abc/def/photo.png')}">`
    );
    // JSON sent labelled a picture, which a reader parses all the same.
    const unicodeEscaped = [...KEY].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
    write('bodies/labelled.png', `{"debug":"${unicodeEscaped}"}`);
    // The same in UTF-16, by its mark.
    write('bodies/labelled-16.png', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`{"debug":"${unicodeEscaped}"}`, 'utf16le')]));
    write('bodies/notion.json', {
      cover: { type: 'file', file: { url: 'https://files.example/c.png?token=opaque', expiry_time: '2026-12-12T01:00:00.000Z' } }
    });
    write('baseline.json', {
      exchanges: [
        {
          request: { method: 'GET', path: '/a.png', query: { 'X-Amz-Credential': 'AKIA/x', 'X-Amz-Signature': 'ab'.repeat(32) } },
          response: { status: 200 }
        },
        { request: { method: 'GET', path: '/posts', query: { key: 'plain-key-value' } }, response: { status: 200 } },
        // A redirect to the next request, a credential in its address that the recording was never told of.
        {
          request: { method: 'GET', path: '/feed' },
          response: { status: 302, headers: { location: 'https://blog.example.com/feed?secret=s3cr3t-value' } }
        },
        {
          request: { method: 'GET', path: '/preview' },
          response: { status: 302, headers: { location: 'https://blog.example.com/feed?x-vercel-protection-bypass=b7p4ss-value' } }
        },
        // A term is no credential; a session, a key in a header, are.
        {
          request: {
            method: 'GET',
            path: '/exports/course.csv',
            query: { term: 'fall-2026', session: 'live-bearer-value', sessionid: 'live-session-id', accesstoken: 'live-access-token' },
            headers: { 'x-api-key': 'raw-header-value' }
          },
          response: { status: 200 }
        },
        {
          request: { method: 'GET', path: '/export.csv' },
          response: { status: 302, headers: { location: 'https://blog.example.com/report.csv?jwt=eyJhbGciOi.eyJzdWIi.c2lnbmF0dXJl' } }
        },
        {
          request: { method: 'GET', path: '/daily.csv' },
          response: { status: 302, headers: { location: 'https://blog.example.com/export.csv?sid=demo-session-credential' } }
        }
      ]
    });
    expect(replySetProblems(dir, { secrets: [KEY] }).sort()).toEqual(
      [
        'bodies/escaped.json holds the key it was recorded with',
        'bodies/echo.json holds the key it was recorded with',
        'bodies/notion.json holds an address that expires',
        'bodies/feed.xml holds an address that expires',
        'bodies/who.json holds the email address someone@realmail.test',
        'baseline.json’s exchange 0 asks an address that expires',
        'baseline.json’s exchange 0 sends X-Amz-Credential as something other than a secret’s placeholder',
        'baseline.json’s exchange 1 sends key as something other than a secret’s placeholder',
        'bodies/labelled.png holds the key it was recorded with',
        // Refused as what a set never holds: text that is not UTF-8, pictures with metadata or none a reader can check.
        'bodies/labelled-16.png is not UTF-8 text with no byte order mark, which is all a set holds besides placeholder pictures',
        'baseline.json’s exchange 2 redirects with secret as something other than a secret’s placeholder',
        'baseline.json’s exchange 3 redirects with x-vercel-protection-bypass as something other than a secret’s placeholder',
        'baseline.json’s exchange 4 sends session as something other than a secret’s placeholder',
        'baseline.json’s exchange 4 sends x-api-key as something other than a secret’s placeholder',
        'baseline.json’s exchange 4 sends sessionid as something other than a secret’s placeholder',
        'baseline.json’s exchange 4 sends accesstoken as something other than a secret’s placeholder',
        'bodies/link.html holds an address that expires',
        // Each found again wherever an address in text carries it, whether or not the sync asked it.
        'baseline.json holds an address that carries secret as something other than a secret’s placeholder',
        'baseline.json holds an address that carries x-vercel-protection-bypass as something other than a secret’s placeholder',
        'baseline.json’s exchange 0 sends X-Amz-Signature as something other than a secret’s placeholder',
        'bodies/echo.json holds an address that carries key as something other than a secret’s placeholder',
        'bodies/feed.xml holds an address that carries X-Amz-Credential as something other than a secret’s placeholder',
        'bodies/feed.xml holds an address that carries X-Amz-Signature as something other than a secret’s placeholder',
        'bodies/notion.json holds an address that carries token as something other than a secret’s placeholder',
        // A link the sync never follows, a signed address in a path, an address three links deep, a redirect's JWT.
        'bodies/post.json holds an address that carries access_token as something other than a secret’s placeholder',
        'bodies/post.json holds an address that carries X-Amz-Credential as something other than a secret’s placeholder',
        'bodies/post.json holds an address that carries X-Amz-Signature as something other than a secret’s placeholder',
        'bodies/post.json holds an address that expires',
        'bodies/tracked.html holds an address that expires',
        'baseline.json’s exchange 5 redirects with jwt as something other than a secret’s placeholder',
        'baseline.json holds an address that carries jwt as something other than a secret’s placeholder',
        // A session by its short name, a value behind a character reference, a field named for a token, the key behind
        // an escape that is no UTF-8.
        'baseline.json’s exchange 6 redirects with sid as something other than a secret’s placeholder',
        'baseline.json holds an address that carries sid as something other than a secret’s placeholder',
        'bodies/page.html holds an address that carries access_token as something other than a secret’s placeholder',
        'bodies/latin.html holds the key it was recorded with',
        'bodies/quoted.html holds an address that carries password as something other than a secret’s placeholder',
        'bodies/cover.png is a picture that cannot be read to check',
        'bodies/meta.png is a picture that cannot be read to check',
        "bodies/users.json holds a user's id that is no stand-in",
        "bodies/users.json holds a user's name that is no stand-in",
        'bodies/doubled.html holds an address that carries token as something other than a secret’s placeholder',
        'bodies/photo.jpg is a picture that holds metadata'
      ].sort()
    );
    // A value the scrubber found as the account's own, left in a form it never writes (an HTML entity): refused.
    const author = tempDir('author-');
    writeFileSync(join(author, 'post.json'), JSON.stringify({ html: '<p>By R&eacute;my, with Lightroom</p>' }));
    expect(replySetProblems(author, { personal: ['Rémy'] })).toEqual(["post.json holds a value of the recording account's own"]);
    // A name only as a word of its own (`Li` is no part of `Lightroom`); a number never in text, where any may be it.
    expect(replySetProblems(author, { personal: ['Li', 'Ré', '17'] })).toEqual([]);
    // A key in a page's form: a character reference for its `+`, read before the form's spaces; and the same page
    // inside a feed, its reference escaped again.
    const form = tempDir('form-');
    writeFileSync(join(form, 'page.json'), JSON.stringify({ html: 'submitted=Ab%2BC&#43;D' }));
    // A letter escaped that no encoder escapes (`%62`), so only reading it as a form, after both references, finds it.
    writeFileSync(join(form, 'feed.xml'), '<content type="html">submitted=A%62%2BC&amp;#43;D</content>');
    // A key with a letter a page writes by name.
    writeFileSync(join(form, 'named.xml'), '<content>cl&eacute;-secr&egrave;te-1</content>');
    expect(replySetProblems(form, { secrets: ['Ab+C D', 'clé-secrète-1'] }).sort()).toEqual([
      'feed.xml holds the key it was recorded with',
      'named.xml holds the key it was recorded with',
      'page.json holds the key it was recorded with'
    ]);
    // An address a reply said expires, copied with its ampersand by number, in a query that is no signature's.
    const copied = tempDir('copied-');
    writeFileSync(join(copied, 'page.json'), JSON.stringify({ html: '<a href="https://files.example/d.png?ticket=t&#38;download=1">' }));
    expect(replySetProblems(copied, { expiring: ['https://files.example/d.png?ticket=t&download=1'] })).toEqual([
      'page.json holds an address that expires'
    ]);
    expect(replySetProblems(copied)).toEqual([]);
    // A value a `replace` writes over, left where a reply holds it as a number (Storyblok's space ID), or in text: refused.
    // One its own stand-in starts with is no leftover.
    const space = '123456789012345';
    const replacedSet = tempDir('replaced-');
    writeFileSync(join(replacedSet, 'space.json'), JSON.stringify({ space: { id: Number(space) } }));
    writeFileSync(join(replacedSet, 'asset.json'), JSON.stringify({ src: `https://a.storyblok.com/f/${space}/beds.jpg` }));
    // Stand-ins alone, however many to a field, the origin of one with a path, and text that would join into the original
    // if a stand-in were cut out rather than set aside, are no leftover.
    writeFileSync(
      join(replacedSet, 'stand-in.json'),
      JSON.stringify({
        url: 'https://cms.example.com.test/x https://cms.example.com.test/y',
        joined: 'https://cms.exahttps://cms.example.com.testmple.com',
        size: 2970,
        origin: 'https://api.example.com.test'
      })
    );
    // The original as JSON may write a number, in its exponent form, is found as the number it is.
    writeFileSync(join(replacedSet, 'exponent.json'), `{"space":{"id":1.23456789012345e14}}`);
    // An origin given with its port is also found as an address writes it, without one.
    writeFileSync(join(replacedSet, 'origin.json'), JSON.stringify({ html: '<a href="https://media.example.com/a">a</a>' }));
    // The original left beside its stand-in is still found.
    writeFileSync(
      join(replacedSet, 'both.json'),
      JSON.stringify({ url: 'https://cms.example.com.test/x', next: 'https://cms.example.com/y' })
    );
    const told: Array<[string, string]> = [
      [space, '100000000000001'],
      ['https://cms.example.com', 'https://cms.example.com.test'],
      ['https://media.example.com:443', 'https://media.example.com.test'],
      ['https://api.example.com:443', 'https://api.example.com.test/cms']
    ];
    expect(replySetProblems(replacedSet, { replaced: told }).sort()).toEqual([
      'asset.json holds a value it was told to write over',
      'both.json holds a value it was told to write over',
      'exponent.json holds a value it was told to write over',
      'origin.json holds a value it was told to write over',
      'space.json holds a value it was told to write over'
    ]);
    // The scrubber writes such a number over as the number it is told to, and keeps every other number.
    expect(scrubber({ secrets: {}, replace: told }).json({ space: { id: Number(space), version: 1797172814, slug: space } })).toEqual({
      space: { id: 100000000000001, version: 1797172814, slug: '100000000000001' }
    });
    // What a set never holds: text in another encoding, a picture the source sent (too big, or with metadata), a
    // credential by its shape, found with no recorded values to look for.
    const kinds = tempDir('kinds-');
    writeFileSync(join(kinds, 'latin.json'), Buffer.from('{"by":"Ren\xe9"}', 'latin1'));
    writeFileSync(join(kinds, 'notion.json'), JSON.stringify({ debug: `token ntn_${'a1B2'.repeat(12)}` }));
    const { default: sharp } = await import('sharp');
    writeFileSync(
      join(kinds, 'photo.jpg'),
      await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 1, g: 2, b: 3 } } })
        .jpeg()
        .withMetadata({ exif: { IFD0: { Artist: 'Owner' } } })
        .toBuffer()
    );
    writeFileSync(
      join(kinds, 'big.png'),
      await sharp({
        create: { width: 64, height: 64, channels: 3, background: { r: 0, g: 0, b: 0 }, noise: { type: 'gaussian', mean: 128, sigma: 60 } }
      })
        .png()
        .toBuffer()
    );
    expect(replySetProblems(kinds).sort()).toEqual([
      'big.png is a picture of ' +
        statSync(join(kinds, 'big.png')).size +
        ' bytes, bigger than a placeholder (1024): pictures are kept as placeholders',
      'latin.json is not UTF-8 text with no byte order mark, which is all a set holds besides placeholder pictures',
      'notion.json holds what looks like a Notion token',
      'photo.jpg is a picture that holds metadata'
    ]);
    // Without the key, every other check still refuses it: the committed sets are checked so.
    expect(replySetProblems(dir)).toEqual(
      expect.arrayContaining([
        'bodies/feed.xml holds an address that expires',
        'bodies/who.json holds the email address someone@realmail.test'
      ])
    );
  });
});

/** A PNG chunk of `type` holding `data` (its checksum left as zeros, which no reader here checks). */
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
}

/** Every file under `dir`, by its path from there. */
const filesUnder = (dir: string) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(dir, f)).isFile());
