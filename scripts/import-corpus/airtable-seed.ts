/**
 * Makes an Airtable base hold the import corpus's reference posts (#5589), as the Airtable seed (#5597), so its Web API
 * replies can be recorded (`record.ts`, #5607). It writes through Airtable's Web API with a personal access token kept
 * in a file (mode 0600, never printed), and deletes nothing it didn't make:
 *
 *   npx tsx scripts/import-corpus/airtable-seed.ts fill    --workspace <wsp…> [--state .tmp/airtable-seed]
 *   npx tsx scripts/import-corpus/airtable-seed.ts change  # before the recorder's `changed` capture
 *   npx tsx scripts/import-corpus/airtable-seed.ts delete  # before its `deleted` capture
 *   npx tsx scripts/import-corpus/airtable-seed.ts restore # puts both back
 *
 * The token is read from `<state>/token` (made at airtable.com/create/tokens with the data.records and schema.bases
 * scopes and access to the workspace, and deleted there after). `fill` makes a base with a Posts table and creates a
 * record for each post, in the manifest's order, attaching its pictures. Airtable has no drafts: a post that isn't
 * published has its Draft box ticked. `delete` keeps the record's fields, and its attachments by name, so `restore` can
 * make it again, uploading its pictures from the reference. A restore can be run again after one that stopped partway,
 * or after a delete that failed. tests/import-corpus/airtable/README.md says what Airtable can't hold.
 */
import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { toAirtableMarkdown } from './airtable-markdown';

const REF = resolve(dirname(fileURLToPath(import.meta.url)), '../../tests/import-corpus/reference');
const API = 'https://api.airtable.com/v0';
const CONTENT = 'https://content.airtable.com/v0';
const TABLE = 'Posts';
const CHANGED = 'compost-heap';
const DELETED = 'harvest-supper';

type Front = { description?: string; image?: string };
type RefPost = {
  file: string;
  title: string;
  slug: string;
  date: string;
  status: string;
  authors: string[];
  categories: string[];
  tags: string[];
};
type Manifest = {
  authors: string[];
  categories: { name: string; parent?: string }[];
  posts: RefPost[];
  pictures: { present: string[]; missing: string[] };
};
type AirRecord = { id: string; createdTime: string; fields: Record<string, unknown> };
/** The deleted record as `delete` keeps it: its fields, and its attachments by name, in each field's order. */
type Deleted = { fields: Record<string, unknown>; attachments: Record<string, string[]> };
type State = { base: string; deleted?: Deleted };

type Command = 'fill' | 'change' | 'delete' | 'restore';
/** The options each command takes. Any other, or one given twice or without a value, is refused before a request. */
const OPTIONS: Record<Command, string[]> = { fill: ['workspace', 'state'], change: ['state'], delete: ['state'], restore: ['state'] };
const USAGE = 'Usage: airtable-seed.ts fill --workspace <wsp…> | change | delete | restore [--state .tmp/airtable-seed]';

/** The command and its options, as `--name value` or `--name=value`, or what's wrong with them. */
export function parseArgs(argv: string[]): { command: Command; options: Record<string, string> } | { error: string } {
  const command = argv[0] as Command;
  if (!Object.hasOwn(OPTIONS, command ?? '')) return { error: USAGE };
  const options: Record<string, string> = {};
  for (let i = 1; i < argv.length; i++) {
    const m = argv[i]!.match(/^--([a-z]+)(?:=(.*))?$/s);
    if (!m || !OPTIONS[command].includes(m[1]!)) return { error: `${command} takes no ${argv[i]}. ${USAGE}` };
    const value = m[2] ?? argv[++i];
    if (!value || (m[2] === undefined && value.startsWith('--'))) return { error: `--${m[1]} needs a value.` };
    if (Object.hasOwn(options, m[1]!)) return { error: `--${m[1]} is given twice.` };
    options[m[1]!] = value;
  }
  return { command, options };
}

/** Where a run keeps the token and the base it made. */
type Seed = { stateDir: string };
const stateFile = (seed: Seed) => join(seed.stateDir, 'state.json');
const token = (seed: Seed) => {
  const file = join(seed.stateDir, 'token');
  if (!existsSync(file)) throw new Error(`No ${file}: save a personal access token there first.`);
  return readFileSync(file, 'utf8').trim();
};
const state = (seed: Seed): State => {
  if (!existsSync(stateFile(seed))) throw new Error(`No ${stateFile(seed)}: run fill first.`);
  const s = JSON.parse(readFileSync(stateFile(seed), 'utf8')) as State;
  if (!/^app[A-Za-z0-9]{14}$/.test(s.base)) throw new Error(`${s.base} isn't an Airtable base ID.`);
  return s;
};
/** Writes the state whole or not at all, since it can hold the only copy of a deleted record. */
const save = (seed: Seed, s: State) => {
  const tmp = `${stateFile(seed)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, stateFile(seed));
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A Web API request with the token, its reply's JSON given the shape `T` the caller knows the endpoint answers with. */
async function call<T>(seed: Seed, method: string, url: string, json?: unknown): Promise<T> {
  // Airtable answers more than five requests a second for a base with 429: wait and ask again.
  for (let tries = 0; ; tries++) {
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token(seed)}`, ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined
    });
    const text = await res.text();
    if (res.status === 429 && tries < 6) {
      await pause(31000);
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${new URL(url).pathname}: ${res.status} ${text.slice(0, 600)}`);
    await pause(250);
    return (text ? JSON.parse(text) : {}) as T;
  }
}
const records = (base: string) => `${API}/${base}/${encodeURIComponent(TABLE)}`;

function read(file: string): { front: Front; body: string } {
  const m = readFileSync(join(REF, file), 'utf8').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file} has no front matter.`);
  return { front: load(m[1]!) as Front, body: m[2]! };
}

const TYPE_OF: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic'
};

const PICTURES = join(REF, 'posts/pictures');
const manifest = () => JSON.parse(readFileSync(join(REF, 'manifest.json'), 'utf8')) as Manifest;

/** Attaches one picture to a record's attachment field, as Airtable's uploader does, by its bytes. */
async function attach(seed: Seed, base: string, record: string, field: string, name: string) {
  const bytes = readFileSync(join(PICTURES, name));
  await call(seed, 'POST', `${CONTENT}/${base}/${record}/${encodeURIComponent(field)}/uploadAttachment`, {
    contentType: TYPE_OF[name.slice(name.lastIndexOf('.'))],
    file: bytes.toString('base64'),
    filename: name
  });
}

/** How far apart records are made: Airtable's `createdTime` counts whole seconds, and a sync reads records in that order. */
const CREATE_GAP = 2000;

async function fill(seed: Seed, workspace: string | undefined): Promise<void> {
  if (!workspace || !/^wsp[A-Za-z0-9]{14}$/.test(workspace)) throw new Error('fill needs --workspace <wsp…>.');
  if (existsSync(stateFile(seed)) && state(seed).deleted) throw new Error(`${DELETED} is deleted from the last base: run restore first.`);
  const ref = manifest();
  const choices = (names: string[]) => ({ choices: [...new Set(names)].map((name) => ({ name })) });
  const made = await call<{ id: string }>(seed, 'POST', `${API}/meta/bases`, {
    name: 'Import corpus seed',
    workspaceId: workspace,
    tables: [
      {
        name: TABLE,
        fields: [
          { name: 'Name', type: 'singleLineText' },
          { name: 'Slug', type: 'singleLineText' },
          { name: 'Published', type: 'date', options: { dateFormat: { name: 'iso' } } },
          { name: 'Status', type: 'singleSelect', options: choices(['Published', 'Draft', 'Scheduled', 'Private']) },
          { name: 'Draft', type: 'checkbox', options: { icon: 'check', color: 'greenBright' } },
          { name: 'Excerpt', type: 'multilineText' },
          { name: 'Body', type: 'richText' },
          { name: 'Featured image', type: 'multipleAttachments' },
          { name: 'Gallery', type: 'multipleAttachments' },
          { name: 'Authors', type: 'multipleSelects', options: choices(ref.authors) },
          { name: 'Categories', type: 'multipleSelects', options: choices(ref.categories.map((c) => c.name)) },
          { name: 'Tags', type: 'multipleSelects', options: choices(ref.posts.flatMap((p) => p.tags)) }
        ]
      }
    ]
  });
  const s: State = { base: made.id };
  save(seed, s);
  console.log(`Made the base ${s.base}, kept in ${stateFile(seed)}.`);

  const STATUS: Record<string, string> = { published: 'Published', draft: 'Draft', scheduled: 'Scheduled', private: 'Private' };
  const present = new Set(ref.pictures.present);
  let last = 0;
  for (const p of ref.posts) {
    const { front, body } = read(p.file);
    const { markdown, pictures } = toAirtableMarkdown(body);
    const published = p.status === 'published';
    // One record a request, each sent two seconds after Airtable answered for the one before it, so each is made in a
    // later second and `createdTime` keeps the manifest's order.
    await pause(Math.max(0, last + CREATE_GAP - Date.now()));
    const {
      records: [rec]
    } = await call<{ records: AirRecord[] }>(seed, 'POST', records(s.base), {
      records: [
        {
          fields: {
            Name: p.title,
            Slug: p.slug,
            Published: p.date.slice(0, 10),
            Status: STATUS[p.status] ?? 'Draft',
            ...(published ? {} : { Draft: true }),
            ...(front.description ? { Excerpt: front.description } : {}),
            Body: markdown,
            Authors: p.authors,
            Categories: p.categories,
            ...(p.tags.length ? { Tags: p.tags } : {})
          }
        }
      ]
    });
    last = Date.now();
    // A missing picture can't be attached: Airtable keeps a copy of every file it is given.
    const featured = front.image ? basename(front.image) : null;
    if (featured && present.has(featured)) await attach(seed, s.base, rec!.id, 'Featured image', featured);
    for (const src of pictures) if (present.has(basename(src))) await attach(seed, s.base, rec!.id, 'Gallery', basename(src));
    console.log(`Made ${p.slug}${published ? '' : ' as a draft'}.`);
  }
}

/** A formula matching the records whose Slug is `slug`, as a string literal Airtable reads back to `slug`. */
export const slugFormula = (slug: string) => `{Slug} = '${slug.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The records whose Slug is `slug`. */
async function withSlug(seed: Seed, base: string, slug: string): Promise<AirRecord[]> {
  const u = new URL(records(base));
  u.searchParams.set('filterByFormula', slugFormula(slug));
  return (await call<{ records: AirRecord[] }>(seed, 'GET', u.href)).records;
}

/** The one record whose Slug is `slug`. */
async function bySlug(seed: Seed, base: string, slug: string): Promise<AirRecord> {
  const found = await withSlug(seed, base, slug);
  if (found.length !== 1) throw new Error(`${found.length} records have the slug ${slug}.`);
  return found[0]!;
}

/** The seed's columns: those a record is made with, and those its pictures are uploaded to. */
const WRITABLE = ['Name', 'Slug', 'Published', 'Status', 'Draft', 'Excerpt', 'Body', 'Authors', 'Categories', 'Tags'];
const ATTACHMENTS = ['Featured image', 'Gallery'];
type Attachment = { filename: string; size?: number };
/** A value one of the seed's own columns holds: text, a date, a checkbox, or the names a select holds. */
const plain = (v: unknown) =>
  typeof v === 'string' || typeof v === 'boolean' || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

const run: Record<Command, (seed: Seed, options: Record<string, string>) => Promise<void>> = {
  fill: (seed, options) => fill(seed, options.workspace),
  async change(seed) {
    const s = state(seed);
    const r = await bySlug(seed, s.base, CHANGED);
    const title = String(r.fields.Name).replace(/ \(updated\)$/, '');
    await call(seed, 'PATCH', records(s.base), { records: [{ id: r.id, fields: { Name: `${title} (updated)` } }] });
    console.log(`Changed ${CHANGED}'s title.`);
  },
  async delete(seed) {
    const s = state(seed);
    if (s.deleted) throw new Error(`${DELETED} is deleted already: run restore first.`);
    const r = await bySlug(seed, s.base, DELETED);
    // Kept first, so it can be made again: a deleted record comes back as a new one, with a new ID. Its pictures are kept
    // by name, to be uploaded again from the reference, since the addresses Airtable signs for them expire. Anything the
    // seed didn't make couldn't be made again, so it is refused before anything is deleted.
    const present = new Set(manifest().pictures.present);
    const kept: Deleted = { fields: {}, attachments: {} };
    for (const [k, v] of Object.entries(r.fields)) {
      if (WRITABLE.includes(k) && plain(v)) kept.fields[k] = v;
      else if (ATTACHMENTS.includes(k) && Array.isArray(v)) {
        for (const a of v as Attachment[])
          if (
            !present.has(a.filename) ||
            !existsSync(join(PICTURES, a.filename)) ||
            (a.size !== undefined && a.size !== statSync(join(PICTURES, a.filename)).size)
          )
            throw new Error(`${DELETED}'s ${k} holds ${a.filename}, which isn't a reference picture, so it couldn't be restored.`);
        kept.attachments[k] = (v as Attachment[]).map((a) => a.filename);
      } else throw new Error(`${DELETED}'s ${k} isn't a field the seed makes, so it couldn't be restored.`);
    }
    save(seed, { ...s, deleted: kept });
    await call(seed, 'DELETE', `${records(s.base)}/${r.id}`);
    console.log(`Deleted ${DELETED}.`);
  },
  async restore(seed) {
    const s = state(seed);
    if (s.deleted) {
      // A delete that failed, or a restore that stopped partway, left the record there: finish it rather than make another.
      const found = await withSlug(seed, s.base, DELETED);
      if (found.length > 1) throw new Error(`${found.length} records have the slug ${DELETED}.`);
      const rec =
        found[0] ??
        (await call<{ records: AirRecord[] }>(seed, 'POST', records(s.base), { records: [{ fields: s.deleted.fields }] })).records[0]!;
      for (const [k, names] of Object.entries(s.deleted.attachments)) {
        // Each copy it has stands for one it should have; the rest are uploaded.
        const has = (Array.isArray(rec.fields[k]) ? (rec.fields[k] as Attachment[]) : []).map((a) => a.filename);
        for (const name of names) {
          const at = has.indexOf(name);
          if (at >= 0) has.splice(at, 1);
          else await attach(seed, s.base, rec.id, k, name);
        }
      }
      save(seed, { base: s.base });
    }
    const r = await bySlug(seed, s.base, CHANGED);
    await call(seed, 'PATCH', records(s.base), {
      records: [{ id: r.id, fields: { Name: String(r.fields.Name).replace(/ \(updated\)$/, '') } }]
    });
    console.log('Restored both.');
  }
};

/** Runs the command `argv` names, and answers with the exit code. */
export async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if ('error' in parsed) {
    console.error(parsed.error);
    return 2;
  }
  try {
    await run[parsed.command]({ stateDir: resolve(parsed.options.state ?? '.tmp/airtable-seed') }, parsed.options);
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return 1;
  }
}

const real = (path: string) => (existsSync(path) ? realpathSync(path) : resolve(path));
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url)))
  void main(process.argv.slice(2)).then((code) => process.exit(code));
