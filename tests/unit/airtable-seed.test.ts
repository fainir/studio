/**
 * The Airtable seed's script (scripts/import-corpus/airtable-markdown.ts, #5597): the reference content as the Markdown
 * an Airtable rich text field holds. What Airtable made of it was recorded (tests/import-corpus/airtable/blog/), and
 * these keep the seed to that recording as a sync reads it: Airtable writes the same text its own way (no escapes, a
 * link whose words are its address as `<address>`, a newline at the end), which reads the same.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { toAirtableMarkdown } from '../../scripts/import-corpus/airtable-markdown';
import { main, parseArgs, slugFormula } from '../../scripts/import-corpus/airtable-seed';
import { markdownRichText } from '../../src/main/sources/richtext';

const REF = 'tests/import-corpus/reference';
const RECORDING = 'tests/import-corpus/airtable/blog/bodies/baseline-1.json';
const body = (file: string) => readFileSync(`${REF}/${file}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '');

type AirRecord = { fields: { Slug: string; Body?: string; Draft?: boolean; Gallery?: { filename: string }[] } };
const recorded = (JSON.parse(readFileSync(RECORDING, 'utf8')) as { records: AirRecord[] }).records;
const manifest = JSON.parse(readFileSync(`${REF}/manifest.json`, 'utf8')) as {
  posts: { file: string; slug: string; status: string }[];
  pictures: { missing: string[] };
};

describe('the Airtable seed', () => {
  it('writes each post’s text as the recording holds it, read as a sync reads it', () => {
    // Every post once, its Draft box ticked where it isn't published.
    expect(recorded.map((r) => r.fields.Slug).sort()).toEqual(manifest.posts.map((p) => p.slug).sort());
    for (const p of manifest.posts) {
      const r = recorded.find((x) => x.fields.Slug === p.slug)!;
      expect(r.fields.Draft === true, p.slug).toBe(p.status !== 'published');
      expect(markdownRichText(toAirtableMarkdown(body(p.file)).markdown), p.slug).toEqual(markdownRichText(r.fields.Body ?? ''));
    }
  });

  it('attaches each picture a post shows to its Gallery, the missing one aside', () => {
    for (const p of manifest.posts) {
      const shown = toAirtableMarkdown(body(p.file)).pictures.map((src) => basename(src));
      const attached = (recorded.find((x) => x.fields.Slug === p.slug)!.fields.Gallery ?? []).map((a) => a.filename);
      expect(attached, p.slug).toEqual(shown.filter((name) => !manifest.pictures.missing.includes(name)));
    }
  });
});

describe('the Airtable seed’s commands', () => {
  const BASE = 'appTestBase000001';
  const API = `https://api.airtable.com/v0/${BASE}/Posts`;
  const SIGNED = 'https://v5.airtableusercontent.com/v3/u/signed/beds.jpg';
  const BEDS = readFileSync(`${REF}/posts/pictures/beds.jpg`);
  type Row = { id: string; createdTime: string; fields: Record<string, unknown> };
  type Sent = { method: string; url: string; body: Record<string, unknown> | null; at: number };
  let dir: string;
  let rows: Row[];
  let requests: Sent[];
  let made: number;
  /** Requests the fake refuses once, by `METHOD path` prefix, as Airtable failing part way would. */
  let failOnce: string[];
  /** A virtual clock: the seed's pauses advance it, and each create takes `createTakes` of it. */
  let clock: number;
  let createTakes: number;

  /** Airtable's Web API for the one table the seed reads and writes, kept in `rows`, with the requests it was sent. */
  const airtable = async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    requests.push({ method, url: url.href, body, at: clock });
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer patTest');
    const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });
    const fail = failOnce.findIndex((f) => `${method} ${url.pathname}`.startsWith(f));
    if (fail >= 0) {
      failOnce.splice(fail, 1);
      return reply({ error: { type: 'SERVER_ERROR' } }, 503);
    }
    const row = (id: string) => rows.find((r) => r.id === id) ?? expect.fail(`No record ${id}`);
    const upload = url.href.match(/^https:\/\/content\.airtable\.com\/v0\/appTestBase000001\/(rec\w+)\/([^/]+)\/uploadAttachment$/);
    if (upload && method === 'POST') {
      const r = row(upload[1]!);
      const field = decodeURIComponent(upload[2]!);
      expect(['Featured image', 'Gallery']).toContain(field);
      const size = Buffer.from(String(body!.file), 'base64').length;
      r.fields[field] = [...((r.fields[field] as unknown[]) ?? []), { id: `att${++made}`, url: SIGNED, filename: body!.filename, size }];
      return reply({ id: r.id, fields: r.fields });
    }
    if (url.href === 'https://api.airtable.com/v0/meta/bases' && method === 'POST') return reply({ id: BASE });
    if (`${url.origin}${url.pathname}` === API && method === 'GET') {
      const slug = url.searchParams.get('filterByFormula')!.match(/^\{Slug\} = '([\w-]+)'$/)![1];
      return reply({ records: rows.filter((r) => r.fields.Slug === slug) });
    }
    if (url.href === API && method === 'POST') {
      clock += createTakes;
      const created = (body!.records as { fields: Record<string, unknown> }[]).map((r) => ({
        id: `recMade${++made}`,
        createdTime: new Date(clock).toISOString(),
        fields: { ...r.fields }
      }));
      rows.push(...created);
      return reply({ records: created });
    }
    if (url.href === API && method === 'PATCH') {
      for (const r of body!.records as { id: string; fields: Record<string, unknown> }[]) Object.assign(row(r.id).fields, r.fields);
      return reply({ records: [] });
    }
    const del = url.href.match(/^https:\/\/api\.airtable\.com\/v0\/appTestBase000001\/Posts\/(rec\w+)$/);
    if (del && method === 'DELETE') {
      row(del[1]!);
      rows = rows.filter((r) => r.id !== del[1]);
      return reply({ id: del[1], deleted: true });
    }
    return expect.fail(`Unexpected ${method} ${url.href}`);
  };
  const fetchSpy = vi.fn(airtable);
  const savedState = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) as Record<string, unknown>;
  const keep = (deleted: unknown) => writeFileSync(join(dir, 'state.json'), JSON.stringify({ base: BASE, deleted }));
  const harvest = () => rows.filter((r) => r.fields.Slug === 'harvest-supper');
  const sent = (method: string, prefix: string) => requests.filter((r) => r.method === method && r.url.startsWith(prefix));
  const creates = () => sent('POST', API).filter((r) => r.url === API);
  const uploads = () => sent('POST', 'https://content.airtable.com/');
  const KEPT = {
    fields: { Name: 'Harvest supper', Slug: 'harvest-supper', Status: 'Published' },
    attachments: { Gallery: ['beds.jpg', 'beds.jpg'] }
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'airtable-seed-'));
    writeFileSync(join(dir, 'token'), 'patTest', { mode: 0o600 });
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ base: BASE }));
    requests = [];
    failOnce = [];
    made = 0;
    clock = 1_000_000;
    createTakes = 0;
    const beds = (id: string) => ({ id, url: SIGNED, filename: 'beds.jpg', size: BEDS.length, type: 'image/jpeg' });
    rows = [
      {
        id: 'recCompost',
        createdTime: '2026-12-13T15:05:00.000Z',
        fields: { Name: 'The compost heap (updated)', Slug: 'compost-heap', Status: 'Published' }
      },
      {
        id: 'recHarvest',
        createdTime: '2026-12-13T15:05:01.000Z',
        fields: { ...KEPT.fields, Gallery: [beds('attOld1'), beds('attOld2')] }
      }
    ];
    fetchSpy.mockClear();
    vi.stubGlobal('fetch', fetchSpy);
    // The seed pauses between requests to stay under Airtable's rate limit: on the virtual clock, at once.
    vi.stubGlobal('setTimeout', (fn: () => void, ms = 0) => {
      clock += ms;
      queueMicrotask(fn);
      return 0;
    });
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an option it doesn’t take, or one without a value, before any request', async () => {
    expect(parseArgs(['delete', '--state=/elsewhere'])).toEqual({ command: 'delete', options: { state: '/elsewhere' } });
    expect(parseArgs(['delete', '--state=--odd'])).toEqual({ command: 'delete', options: { state: '--odd' } });
    expect(parseArgs(['fill', '--workspace', 'wspA', '--state', 'b'])).toEqual({
      command: 'fill',
      options: { workspace: 'wspA', state: 'b' }
    });
    expect(parseArgs(['fill', '--workspace=wspA'])).toEqual({ command: 'fill', options: { workspace: 'wspA' } });
    for (const argv of [
      ['delete', '--stat', dir],
      ['delete', '--state'],
      ['delete', '--state='],
      ['delete', '--state', '--state', dir],
      ['delete', '--state', dir, '--state', dir],
      ['delete', '--workspace=wspA', '--state', dir],
      ['restore', '--workspace', 'wspA', '--state', dir],
      ['change', '--workspace', 'wspA'],
      ['delete', dir],
      ['remove']
    ]) {
      expect(parseArgs(argv), argv.join(' ')).toHaveProperty('error');
      expect(await main(argv), argv.join(' ')).toBe(2);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps the deleted record’s fields, and its pictures by name, never by the address Airtable signed', async () => {
    expect(await main(['delete', `--state=${dir}`])).toBe(0);
    expect(harvest()).toEqual([]);
    expect(savedState().deleted).toEqual(KEPT);
    expect(readFileSync(join(dir, 'state.json'), 'utf8')).not.toContain('airtableusercontent');
    // Deleting again before a restore would replace what was kept, so it is refused before any request.
    requests = [];
    expect(await main(['delete', '--state', dir])).toBe(1);
    expect(requests).toEqual([]);
    expect(savedState().deleted).toEqual(KEPT);
  });

  it('refuses to delete a record holding anything it couldn’t make again', async () => {
    const other = (a: Record<string, unknown>) => ({ id: 'attOther', url: SIGNED, filename: 'beds.jpg', size: BEDS.length, ...a });
    for (const fields of [
      { Gallery: [other({ filename: 'holiday.jpg' })] },
      // A file of the pictures folder that isn't a picture, and a different picture with a reference picture's name.
      { Gallery: [other({ filename: 'make.mjs' })] },
      { 'Featured image': [other({ size: BEDS.length + 1 })] },
      // A column the seed doesn't make, such as a lookup of another table's attachments, or one of its own made into one.
      { 'Photos (from Gardens)': [other({})] },
      { Excerpt: [other({ filename: 'holiday.jpg' })] }
    ]) {
      harvest()[0]!.fields = { ...KEPT.fields, ...fields };
      requests = [];
      expect(await main(['delete', '--state', dir]), JSON.stringify(fields)).toBe(1);
      expect(sent('DELETE', API), JSON.stringify(fields)).toEqual([]);
      expect(savedState().deleted).toBeUndefined();
    }
  });

  it('restores the deleted record with its pictures uploaded from the reference, and the changed title', async () => {
    expect(await main(['delete', '--state', dir])).toBe(0);
    requests = [];
    expect(await main(['restore', '--state', dir])).toBe(0);
    expect(creates().map((r) => r.body)).toEqual([{ records: [{ fields: KEPT.fields }] }]);
    const [restored] = harvest();
    expect(restored!.id).toBe('recMade1');
    const upload = {
      method: 'POST',
      url: `https://content.airtable.com/v0/${BASE}/recMade1/Gallery/uploadAttachment`,
      body: { contentType: 'image/jpeg', file: BEDS.toString('base64'), filename: 'beds.jpg' }
    };
    expect(uploads().map(({ method, url, body }) => ({ method, url, body }))).toEqual([upload, upload]);
    expect((restored!.fields.Gallery as { filename: string }[]).map((a) => a.filename)).toEqual(['beds.jpg', 'beds.jpg']);
    expect(sent('PATCH', API).map((r) => r.body)).toEqual([{ records: [{ id: 'recCompost', fields: { Name: 'The compost heap' } }] }]);
    expect(rows.find((r) => r.id === 'recCompost')!.fields).toEqual({
      Name: 'The compost heap',
      Slug: 'compost-heap',
      Status: 'Published'
    });
    expect(savedState()).toEqual({ base: BASE });
  });

  it('makes no second record when the delete failed', async () => {
    failOnce = [`DELETE /v0/${BASE}/Posts/`];
    expect(await main(['delete', '--state', dir])).toBe(1);
    expect(sent('DELETE', API).map((r) => r.url)).toEqual([`${API}/recHarvest`]);
    expect(harvest().map((r) => r.id)).toEqual(['recHarvest']);
    expect(savedState().deleted).toEqual(KEPT);

    requests = [];
    expect(await main(['restore', '--state', dir])).toBe(0);
    expect(creates()).toEqual([]);
    expect(uploads()).toEqual([]);
    expect(harvest().map((r) => r.id)).toEqual(['recHarvest']);
    expect(savedState()).toEqual({ base: BASE });
  });

  it('finishes the record a restore made when it stopped part way through its pictures', async () => {
    rows = rows.filter((r) => r.id !== 'recHarvest');
    keep(KEPT);
    failOnce = ['POST /v0/appTestBase000001/recMade1/Gallery/uploadAttachment'];
    // The first picture is refused, as if the restore had stopped after making the record.
    expect(await main(['restore', '--state', dir])).toBe(1);
    expect(harvest().map((r) => r.id)).toEqual(['recMade1']);
    expect(savedState().deleted).toEqual(KEPT);

    // Then one of its two pictures went up before the next restore stopped.
    harvest()[0]!.fields.Gallery = [{ id: 'attOne', url: SIGNED, filename: 'beds.jpg', size: BEDS.length }];

    requests = [];
    expect(await main(['restore', '--state', dir])).toBe(0);
    expect(creates()).toEqual([]);
    expect(uploads().map((r) => r.url)).toEqual([`https://content.airtable.com/v0/${BASE}/recMade1/Gallery/uploadAttachment`]);
    expect(harvest().map((r) => r.id)).toEqual(['recMade1']);
    expect((harvest()[0]!.fields.Gallery as unknown[]).length).toBe(2);
    expect(savedState()).toEqual({ base: BASE });
  });

  it('refuses to fill a new base while the last one’s deleted record waits to be restored', async () => {
    keep(KEPT);
    expect(await main(['fill', '--workspace', 'wspTestSpace00001', '--state', dir])).toBe(1);
    expect(requests).toEqual([]);
    expect(savedState().deleted).toEqual(KEPT);
  });

  it('fills a base with every post in the manifest’s order, each made two seconds after the last one answered', async () => {
    rows = [];
    rmSync(join(dir, 'state.json'));
    createTakes = 1500;
    expect(await main(['fill', '--workspace', 'wspTestSpace00001', '--state', dir])).toBe(0);
    expect(savedState()).toEqual({ base: BASE });

    const base = sent('POST', 'https://api.airtable.com/v0/meta/bases')[0]!.body as {
      workspaceId: string;
      tables: { name: string; fields: { name: string; type: string }[] }[];
    };
    expect(base.workspaceId).toBe('wspTestSpace00001');
    expect(base.tables.map((t) => t.name)).toEqual(['Posts']);
    expect(base.tables[0]!.fields.map((f) => `${f.name}: ${f.type}`)).toEqual([
      'Name: singleLineText',
      'Slug: singleLineText',
      'Published: date',
      'Status: singleSelect',
      'Draft: checkbox',
      'Excerpt: multilineText',
      'Body: richText',
      'Featured image: multipleAttachments',
      'Gallery: multipleAttachments',
      'Authors: multipleSelects',
      'Categories: multipleSelects',
      'Tags: multipleSelects'
    ]);

    // One record a request, in the manifest's order, each sent two seconds after the one before was answered.
    const made = creates();
    expect(made.map((r) => (r.body!.records as { fields: { Slug: string } }[]).map((x) => x.fields.Slug))).toEqual(
      manifest.posts.map((p) => [p.slug])
    );
    for (let i = 1; i < made.length; i++) expect(made[i]!.at - (made[i - 1]!.at + createTakes), `create ${i}`).toBeGreaterThanOrEqual(2000);
    expect(new Set(rows.map((r) => r.createdTime.slice(0, 19))).size).toBe(manifest.posts.length);

    for (const p of manifest.posts) {
      const r = rows.find((x) => x.fields.Slug === p.slug)!;
      expect(r.fields.Draft, p.slug).toBe(p.status === 'published' ? undefined : true);
      expect(r.fields.Body, p.slug).toBe(toAirtableMarkdown(body(p.file)).markdown);
      // Every picture the post shows is attached, the missing one aside, which the reference names.
      const shown = toAirtableMarkdown(body(p.file)).pictures.map((src) => basename(src));
      const gallery = ((r.fields.Gallery as { filename: string }[]) ?? []).map((a) => a.filename);
      expect(gallery, p.slug).toEqual(shown.filter((name) => !manifest.pictures.missing.includes(name)));
    }
    // The featured pictures as the recording has them: the missing one can't be attached.
    const featured = rows.filter((r) => r.fields['Featured image']).map((r) => r.fields.Slug);
    const recordedFeatured = recorded.filter((r) => (r.fields as Record<string, unknown>)['Featured image']).map((r) => r.fields.Slug);
    expect(featured.sort()).toEqual(recordedFeatured.sort());
    expect(featured.length).toBeGreaterThan(0);
  });

  it('writes a slug into its formula as a string Airtable reads back to the slug', () => {
    expect(slugFormula('compost-heap')).toBe("{Slug} = 'compost-heap'");
    expect(slugFormula("it's")).toBe("{Slug} = 'it\\'s'");
    expect(slugFormula('a\\')).toBe("{Slug} = 'a\\\\'");
    expect(slugFormula("a\\'b")).toBe("{Slug} = 'a\\\\\\'b'");
    expect(slugFormula("x'y'z\\\\")).toBe("{Slug} = 'x\\'y\\'z\\\\\\\\'");
  });
});
