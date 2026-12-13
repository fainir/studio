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
 * published has its Draft box ticked. tests/import-corpus/airtable/README.md says what Airtable can't hold.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
type State = { base: string; deleted?: Record<string, unknown> };

const args = process.argv.slice(2);
const option = (name: string, fallback?: string) => {
  const at = args.indexOf(`--${name}`);
  return at > 0 && args[at + 1] ? args[at + 1]! : fallback;
};
const stateDir = resolve(option('state', '.tmp/airtable-seed')!);
const stateFile = join(stateDir, 'state.json');
const token = () => {
  const file = join(stateDir, 'token');
  if (!existsSync(file)) throw new Error(`No ${file}: save a personal access token there first.`);
  return readFileSync(file, 'utf8').trim();
};
const state = (): State => {
  if (!existsSync(stateFile)) throw new Error(`No ${stateFile}: run fill first.`);
  const s = JSON.parse(readFileSync(stateFile, 'utf8')) as State;
  if (!/^app[A-Za-z0-9]{14}$/.test(s.base)) throw new Error(`${s.base} isn't an Airtable base ID.`);
  return s;
};
const save = (s: State) => writeFileSync(stateFile, JSON.stringify(s, null, 2));

/** A Web API request with the token, its reply's JSON given the shape `T` the caller knows the endpoint answers with. */
async function call<T>(method: string, url: string, json?: unknown): Promise<T> {
  // Airtable answers more than five requests a second for a base with 429: wait and ask again.
  for (let tries = 0; ; tries++) {
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token()}`, ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined
    });
    const text = await res.text();
    if (res.status === 429 && tries < 6) {
      await new Promise((r) => setTimeout(r, 31000));
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${new URL(url).pathname}: ${res.status} ${text.slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 250));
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

/** Attaches one picture to a record's attachment field, as Airtable's uploader does, by its bytes. */
async function attach(base: string, record: string, field: string, name: string) {
  const bytes = readFileSync(join(REF, 'posts/pictures', name));
  await call('POST', `${CONTENT}/${base}/${record}/${encodeURIComponent(field)}/uploadAttachment`, {
    contentType: TYPE_OF[name.slice(name.lastIndexOf('.'))],
    file: bytes.toString('base64'),
    filename: name
  });
}

async function fill(): Promise<void> {
  const workspace = option('workspace');
  if (!workspace || !/^wsp[A-Za-z0-9]{14}$/.test(workspace)) throw new Error('fill needs --workspace <wsp…>.');
  const manifest = JSON.parse(readFileSync(join(REF, 'manifest.json'), 'utf8')) as Manifest;
  const choices = (names: string[]) => ({ choices: [...new Set(names)].map((name) => ({ name })) });
  const made = await call<{ id: string }>('POST', `${API}/meta/bases`, {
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
          { name: 'Authors', type: 'multipleSelects', options: choices(manifest.authors) },
          { name: 'Categories', type: 'multipleSelects', options: choices(manifest.categories.map((c) => c.name)) },
          { name: 'Tags', type: 'multipleSelects', options: choices(manifest.posts.flatMap((p) => p.tags)) }
        ]
      }
    ]
  });
  const s: State = { base: made.id };
  save(s);
  console.log('Made the base.');

  const STATUS: Record<string, string> = { published: 'Published', draft: 'Draft', scheduled: 'Scheduled', private: 'Private' };
  const present = new Set(manifest.pictures.present);
  for (const p of manifest.posts) {
    const { front, body } = read(p.file);
    const { markdown, pictures } = toAirtableMarkdown(body);
    const published = p.status === 'published';
    // One record a request, so each is made after the one before it and `createdTime` keeps the manifest's order.
    const {
      records: [rec]
    } = await call<{ records: AirRecord[] }>('POST', records(s.base), {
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
    // A missing picture can't be attached: Airtable keeps a copy of every file it is given.
    const featured = front.image ? basename(front.image) : null;
    if (featured && present.has(featured)) await attach(s.base, rec!.id, 'Featured image', featured);
    for (const src of pictures) if (present.has(basename(src))) await attach(s.base, rec!.id, 'Gallery', basename(src));
    console.log(`Made ${p.slug}${published ? '' : ' as a draft'}.`);
  }
}

/** The record whose Slug is `slug`. */
async function bySlug(base: string, slug: string): Promise<AirRecord> {
  const u = new URL(records(base));
  u.searchParams.set('filterByFormula', `{Slug} = '${slug.replace(/'/g, "\\'")}'`);
  const { records: found } = await call<{ records: AirRecord[] }>('GET', u.href);
  if (found.length !== 1) throw new Error(`${found.length} records have the slug ${slug}.`);
  return found[0]!;
}

const run: Record<string, () => Promise<void>> = {
  fill,
  async change() {
    const s = state();
    const r = await bySlug(s.base, CHANGED);
    const title = String(r.fields.Name).replace(/ \(updated\)$/, '');
    await call('PATCH', records(s.base), { records: [{ id: r.id, fields: { Name: `${title} (updated)` } }] });
    console.log(`Changed ${CHANGED}'s title.`);
  },
  async delete() {
    const s = state();
    const r = await bySlug(s.base, DELETED);
    // Kept first, so it can be made again: a deleted record comes back as a new one, with a new ID.
    save({ ...s, deleted: r.fields });
    await call('DELETE', `${records(s.base)}/${r.id}`);
    console.log(`Deleted ${DELETED}.`);
  },
  async restore() {
    const s = state();
    if (s.deleted) {
      // Its attachments by the addresses they had, which Airtable copies again while they still answer.
      const fields = Object.fromEntries(
        Object.entries(s.deleted).map(([k, v]) =>
          Array.isArray(v) && v.every((a) => a && typeof a === 'object' && 'url' in a)
            ? [k, v.map((a: { url: string; filename?: string }) => ({ url: a.url, filename: a.filename }))]
            : [k, v]
        )
      );
      await call('POST', records(s.base), { records: [{ fields }] });
      save({ base: s.base });
    }
    const r = await bySlug(s.base, CHANGED);
    await call('PATCH', records(s.base), { records: [{ id: r.id, fields: { Name: String(r.fields.Name).replace(/ \(updated\)$/, '') } }] });
    console.log('Restored both.');
  }
};

const command = Object.hasOwn(run, args[0] ?? '') ? run[args[0]!] : undefined;
if (!command) {
  console.error('Usage: airtable-seed.ts fill --workspace <wsp…> | change | delete | restore [--state .tmp/airtable-seed]');
  process.exit(2);
}
command().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
