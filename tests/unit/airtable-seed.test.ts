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
  const SIGNED = 'https://v5.airtableusercontent.com/v3/u/signed/beds.jpg';
  let dir: string;
  let rows: { id: string; createdTime: string; fields: Record<string, unknown> }[];
  let requests: { method: string; url: URL; body: Record<string, unknown> | null }[];

  /** Airtable's Web API for one table, kept in `rows`, with the requests it was sent. */
  const airtable = async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    requests.push({ method, url, body });
    const reply = (json: unknown) => new Response(JSON.stringify(json), { status: 200 });
    const upload = url.pathname.match(/^\/v0\/app\w+\/(rec\w+)\/([^/]+)\/uploadAttachment$/);
    if (upload) {
      const row = rows.find((r) => r.id === upload[1])!;
      const field = decodeURIComponent(upload[2]!);
      row.fields[field] = [...((row.fields[field] as unknown[]) ?? []), { id: 'attNew', url: SIGNED, filename: body!.filename }];
      return reply({ id: row.id, fields: row.fields });
    }
    if (method === 'GET') {
      const slug = url.searchParams.get('filterByFormula')!.match(/^\{Slug\} = '(.*)'$/)![1];
      return reply({ records: rows.filter((r) => r.fields.Slug === slug) });
    }
    if (method === 'POST') {
      const made = (body!.records as { fields: Record<string, unknown> }[]).map((r, i) => ({
        id: `recMade${rows.length + i}`,
        createdTime: '2026-12-13T15:05:02.000Z',
        fields: { ...r.fields }
      }));
      rows.push(...made);
      return reply({ records: made });
    }
    if (method === 'PATCH') {
      for (const r of body!.records as { id: string; fields: Record<string, unknown> }[])
        Object.assign(rows.find((x) => x.id === r.id)!.fields, r.fields);
      return reply({ records: [] });
    }
    if (method === 'DELETE') {
      rows = rows.filter((r) => !url.pathname.endsWith(`/${r.id}`));
      return reply({ deleted: true });
    }
    throw new Error(`Unexpected ${method} ${url.href}`);
  };
  const fetchSpy = vi.fn(airtable);
  const savedState = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) as Record<string, unknown>;
  const harvest = () => rows.filter((r) => r.fields.Slug === 'harvest-supper');
  const creates = () => requests.filter((r) => r.method === 'POST' && r.url.pathname === `/v0/${BASE}/Posts`);
  const uploads = () => requests.filter((r) => r.url.pathname.endsWith('/uploadAttachment'));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'airtable-seed-'));
    writeFileSync(join(dir, 'token'), 'patTest', { mode: 0o600 });
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ base: BASE }));
    requests = [];
    rows = [
      { id: 'recCompost', createdTime: '2026-12-13T15:05:00.000Z', fields: { Name: 'The compost heap (updated)', Slug: 'compost-heap' } },
      {
        id: 'recHarvest',
        createdTime: '2026-12-13T15:05:01.000Z',
        fields: {
          Name: 'Harvest supper',
          Slug: 'harvest-supper',
          Status: 'Published',
          Gallery: [{ id: 'attOld', url: SIGNED, filename: 'beds.jpg', size: 268, type: 'image/jpeg' }]
        }
      }
    ];
    fetchSpy.mockClear();
    vi.stubGlobal('fetch', fetchSpy);
    // The seed pauses between requests to stay under Airtable's rate limit; the fake has none.
    vi.stubGlobal('setTimeout', (fn: () => void) => (queueMicrotask(fn), 0));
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
    expect(parseArgs(['fill', '--workspace', 'wspA', '--state', 'b'])).toEqual({
      command: 'fill',
      options: { workspace: 'wspA', state: 'b' }
    });
    for (const argv of [
      ['delete', '--stat', dir],
      ['delete', '--state'],
      ['delete', '--state='],
      ['delete', '--state', '--state', dir],
      ['delete', '--state', dir, '--state', dir],
      ['change', '--workspace', 'wspA'],
      ['delete', dir],
      ['remove']
    ]) {
      expect(parseArgs(argv), argv.join(' ')).toHaveProperty('error');
      expect(await main(argv), argv.join(' ')).toBe(2);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps the deleted record’s attachments by name, never by the address Airtable signed', async () => {
    expect(await main(['delete', `--state=${dir}`])).toBe(0);
    expect(harvest()).toEqual([]);
    expect(savedState().deleted).toEqual({
      Name: 'Harvest supper',
      Slug: 'harvest-supper',
      Status: 'Published',
      Gallery: [{ filename: 'beds.jpg' }]
    });
    expect(readFileSync(join(dir, 'state.json'), 'utf8')).not.toContain('airtableusercontent');
    // Deleting again before a restore would lose what was kept.
    expect(await main(['delete', '--state', dir])).toBe(1);
  });

  it('refuses to delete a record holding a file it couldn’t upload again', async () => {
    harvest()[0]!.fields.Gallery = [{ id: 'attOther', url: SIGNED, filename: 'holiday.jpg' }];
    expect(await main(['delete', '--state', dir])).toBe(1);
    expect(harvest()).toHaveLength(1);
    expect(savedState().deleted).toBeUndefined();
  });

  it('restores the deleted record with its pictures uploaded from the reference, and the changed title', async () => {
    expect(await main(['delete', '--state', dir])).toBe(0);
    requests = [];
    expect(await main(['restore', '--state', dir])).toBe(0);
    expect(creates()).toHaveLength(1);
    expect(creates()[0]!.body).toEqual({ records: [{ fields: { Name: 'Harvest supper', Slug: 'harvest-supper', Status: 'Published' } }] });
    expect(uploads().map((r) => [r.url.pathname.split('/').at(-2), r.body!.filename])).toEqual([['Gallery', 'beds.jpg']]);
    expect(uploads()[0]!.body!.file).toBe(readFileSync('tests/import-corpus/reference/posts/pictures/beds.jpg').toString('base64'));
    expect(harvest()).toHaveLength(1);
    expect(rows.find((r) => r.id === 'recCompost')!.fields.Name).toBe('The compost heap');
    expect(savedState()).toEqual({ base: BASE });
  });

  it('makes no second record when the delete failed, or the restore stopped before its uploads', async () => {
    // The delete kept the record, then Airtable refused to delete it.
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({ base: BASE, deleted: { Name: 'Harvest supper', Slug: 'harvest-supper', Gallery: [{ filename: 'beds.jpg' }] } })
    );
    expect(await main(['restore', '--state', dir])).toBe(0);
    expect(creates()).toEqual([]);
    expect(uploads()).toEqual([]);
    expect(harvest()).toHaveLength(1);
    expect(savedState()).toEqual({ base: BASE });

    // A restore made the record and stopped before uploading its picture.
    harvest()[0]!.fields.Gallery = undefined;
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({ base: BASE, deleted: { Name: 'Harvest supper', Slug: 'harvest-supper', Gallery: [{ filename: 'beds.jpg' }] } })
    );
    requests = [];
    expect(await main(['restore', '--state', dir])).toBe(0);
    expect(creates()).toEqual([]);
    expect(uploads().map((r) => r.body!.filename)).toEqual(['beds.jpg']);
    expect(harvest()).toHaveLength(1);
  });

  it('writes a slug into its formula as a string Airtable reads back to the slug', () => {
    expect(slugFormula('compost-heap')).toBe("{Slug} = 'compost-heap'");
    expect(slugFormula("it's")).toBe("{Slug} = 'it\\'s'");
    expect(slugFormula('a\\')).toBe("{Slug} = 'a\\\\'");
    expect(slugFormula("a\\'b")).toBe("{Slug} = 'a\\\\\\'b'");
  });
});
