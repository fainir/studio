/**
 * Makes an empty Contentful space hold the import corpus's reference posts (#5589), as the Contentful seed (#5597), so
 * its Content Delivery API replies can be recorded (`record.ts`, #5607). It works through the Content Management API
 * with a personal access token kept in a file (mode 0600, never printed), and deletes nothing it didn't make:
 *
 *   npx tsx scripts/import-corpus/contentful-seed.ts fill    --space <id> [--state .tmp/contentful-seed]
 *   npx tsx scripts/import-corpus/contentful-seed.ts key     # a Delivery API key to record with, in <state>/keys.json
 *   npx tsx scripts/import-corpus/contentful-seed.ts change  # before the recorder's `changed` capture
 *   npx tsx scripts/import-corpus/contentful-seed.ts delete  # before its `deleted` capture
 *   npx tsx scripts/import-corpus/contentful-seed.ts restore # puts both back
 *   npx tsx scripts/import-corpus/contentful-seed.ts unkey   # deletes the Delivery API key
 *
 * The management token is read from `<state>/cma` (made in Contentful's account settings, and revoked there after).
 * `fill` makes three content types (author, category with a parent, and post), uploads the pictures and creates every
 * entry, in the manifest's order, since the Delivery API is read in the order entries were made.
 * tests/import-corpus/contentful/README.md says what Contentful can't hold.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { toRichText } from './contentful-richtext';

const REF = resolve(dirname(fileURLToPath(import.meta.url)), '../../tests/import-corpus/reference');
const CHANGED = 'compost-heap';
const DELETED = 'harvest-supper';
const CMA = 'https://api.contentful.com';
const UPLOAD = 'https://upload.contentful.com';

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
// `retitling` is the title a retitle saved and hasn't published yet, so a rerun after a failed publish can finish it.
type Keys = { space: string; locale: string; apiKeyId?: string; delivery?: string; retitling?: string };
/** What the Management API answers, as far as the script reads it. */
type Entity = {
  sys: { id: string; version: number; publishedVersion?: number };
  fields: Record<string, Record<string, unknown>>;
  metadata?: unknown;
};
type Asset = Entity & { fields: { file?: Record<string, { url?: string }> } };
type Collection<T> = { total: number; items: T[] };

const USAGE = 'Usage: contentful-seed.ts fill --space <id> | key | change | delete | restore | unkey [--state .tmp/contentful-seed]';
const args = process.argv.slice(2);
// Every flag is one the command takes, with a value: a misspelt or valueless flag stops the script before it reads a
// credential, rather than running against the default state.
const flags = new Map<string, string>();
for (let i = 1; i < args.length; i += 2) {
  const name = args[i]!.replace(/^--/, '');
  const value = args[i + 1];
  const known = name === 'state' || (name === 'space' && args[0] === 'fill');
  if (!args[i]!.startsWith('--') || !known || flags.has(name) || !value || value.startsWith('--')) {
    console.error(`${args[i]} isn't a flag this command takes once, with a value.\n${USAGE}`);
    process.exit(2);
  }
  flags.set(name, value);
}
const option = (name: string, fallback?: string) => flags.get(name) ?? fallback;
const state = resolve(option('state', '.tmp/contentful-seed')!);
const keysFile = join(state, 'keys.json');
const token = () => {
  const file = join(state, 'cma');
  if (!existsSync(file)) throw new Error(`No ${file}: save a personal access token there first.`);
  return readFileSync(file, 'utf8').trim();
};
const keys = (): Keys => {
  if (!existsSync(keysFile)) throw new Error(`No ${keysFile}: run fill first.`);
  return JSON.parse(readFileSync(keysFile, 'utf8')) as Keys;
};
const saveKeys = (k: Keys) => {
  mkdirSync(state, { recursive: true });
  writeFileSync(keysFile, JSON.stringify(k, null, 2), { mode: 0o600 });
  chmodSync(keysFile, 0o600);
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A Management API call, waited out and asked again when Contentful answers 429. */
async function call<T = Entity>(
  path: string,
  init: { method?: string; json?: unknown; bytes?: Buffer; version?: number; base?: string; type?: string } = {}
): Promise<T> {
  const headers: Record<string, string> = { authorization: `Bearer ${token()}` };
  if (init.json !== undefined) headers['content-type'] = 'application/vnd.contentful.management.v1+json';
  if (init.bytes) headers['content-type'] = 'application/octet-stream';
  if (init.version !== undefined) headers['x-contentful-version'] = String(init.version);
  if (init.type) headers['x-contentful-content-type'] = init.type;
  const method = init.method ?? (init.json !== undefined || init.bytes ? 'POST' : 'GET');
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${init.base ?? CMA}${path}`, {
      method,
      headers,
      body: init.bytes ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined)
    });
    const text = await res.text();
    if (res.status === 429 && attempt < 8) {
      await pause(Number(res.headers.get('x-contentful-ratelimit-reset') ?? 1) * 1000 + 200);
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 800)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }
}

const env = (space: string) => `/spaces/${space}/environments/master`;
const link = (linkType: 'Entry' | 'Asset' | 'Environment', id: string) => ({ sys: { type: 'Link', linkType, id } });

function read(file: string): { front: Front; body: string } {
  const m = readFileSync(join(REF, file), 'utf8').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file} has no front matter.`);
  return { front: load(m[1]!) as Front, body: m[2]! };
}

// ---------------------------------------------------------------------------------------------------------------------

const NODE_TYPES = [
  'heading-1',
  'heading-2',
  'heading-3',
  'heading-4',
  'heading-5',
  'heading-6',
  'ordered-list',
  'unordered-list',
  'hr',
  'blockquote',
  'embedded-entry-block',
  'embedded-asset-block',
  'table',
  'hyperlink',
  'entry-hyperlink',
  'asset-hyperlink',
  'embedded-entry-inline'
];
const MARKS = ['bold', 'italic', 'underline', 'code', 'superscript', 'subscript', 'strikethrough'];
const field = (id: string, name: string, type: string, extra: Record<string, unknown> = {}) => ({ id, name, type, ...extra });
const TYPES: Record<string, { name: string; displayField: string; fields: unknown[] }> = {
  author: {
    name: 'Author',
    displayField: 'name',
    fields: [field('name', 'Name', 'Symbol', { required: true }), field('slug', 'Slug', 'Symbol')]
  },
  category: {
    name: 'Category',
    displayField: 'name',
    fields: [
      field('name', 'Name', 'Symbol', { required: true }),
      field('slug', 'Slug', 'Symbol'),
      field('parent', 'Parent', 'Link', { linkType: 'Entry', validations: [{ linkContentType: ['category'] }] })
    ]
  },
  post: {
    name: 'Post',
    displayField: 'title',
    fields: [
      field('title', 'Title', 'Symbol', { required: true }),
      field('slug', 'Slug', 'Symbol'),
      field('publishedDate', 'Published date', 'Date'),
      field('excerpt', 'Excerpt', 'Text'),
      field('featuredImage', 'Featured image', 'Link', { linkType: 'Asset' }),
      // A Rich Text field takes tables only when it says so.
      field('body', 'Body', 'RichText', { validations: [{ enabledNodeTypes: NODE_TYPES }, { enabledMarks: MARKS }] }),
      field('authors', 'Authors', 'Array', { items: { type: 'Link', linkType: 'Entry', validations: [{ linkContentType: ['author'] }] } }),
      field('categories', 'Categories', 'Array', {
        items: { type: 'Link', linkType: 'Entry', validations: [{ linkContentType: ['category'] }] }
      }),
      field('tags', 'Tags', 'Array', { items: { type: 'Symbol' } })
    ]
  }
};

const TYPE_OF: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic'
};

async function publish(space: string, kind: 'entries' | 'assets' | 'content_types', id: string, version: number) {
  return call(`${env(space)}/${kind}/${id}/published`, { method: 'PUT', version });
}

async function fill(): Promise<void> {
  const space = option('space');
  if (!space) throw new Error('fill needs --space <id>.');
  // A key still recorded here belongs to the space this state was used for: `unkey` it first, or it is lost track of.
  if (existsSync(keysFile) && keys().apiKeyId) throw new Error(`${keysFile} still has a Delivery API key: run unkey first.`);
  const manifest = JSON.parse(readFileSync(join(REF, 'manifest.json'), 'utf8')) as Manifest;
  const types = await call<Collection<unknown>>(`${env(space)}/content_types`);
  if (types.total) throw new Error(`Space ${space} has content types already: fill needs an empty space.`);
  const locales = await call<Collection<{ default: boolean; code: string }>>(`${env(space)}/locales`);
  const locale = locales.items.find((l) => l.default)!.code;
  saveKeys({ space, locale });
  const f = (v: unknown) => ({ [locale]: v });

  for (const [id, t] of Object.entries(TYPES)) {
    const made = await call(`${env(space)}/content_types/${id}`, { method: 'PUT', json: t });
    await publish(space, 'content_types', id, made.sys.version);
  }

  // Each picture once; a missing one is an asset with no file, never published, as one whose upload was abandoned.
  const assets = new Map<string, string>();
  for (const name of manifest.pictures.present) {
    const upload = await call(`/spaces/${space}/uploads`, { base: UPLOAD, bytes: readFileSync(join(REF, 'posts/pictures', name)) });
    const ext = name.slice(name.lastIndexOf('.'));
    const made = await call<Asset>(`${env(space)}/assets`, {
      json: {
        fields: {
          title: f(name.replace(/\.[^.]+$/, '')),
          file: f({
            contentType: TYPE_OF[ext] ?? 'application/octet-stream',
            fileName: name,
            uploadFrom: { sys: { type: 'Link', linkType: 'Upload', id: upload.sys.id } }
          })
        }
      }
    });
    await call(`${env(space)}/assets/${made.sys.id}/files/${locale}/process`, { method: 'PUT', version: made.sys.version });
    let asset = made;
    for (let i = 0; i < 30 && !asset.fields.file?.[locale]?.url; i++) {
      await pause(1000);
      asset = await call<Asset>(`${env(space)}/assets/${made.sys.id}`);
    }
    if (!asset.fields.file?.[locale]?.url) throw new Error(`Contentful didn't process ${name}.`);
    await publish(space, 'assets', made.sys.id, asset.sys.version);
    assets.set(name, made.sys.id);
  }
  for (const name of manifest.pictures.missing) {
    const made = await call(`${env(space)}/assets`, { json: { fields: { title: f(name.replace(/\.[^.]+$/, '')) } } });
    assets.set(name, made.sys.id);
  }
  const assetOf = (src: string) => {
    const id = assets.get(basename(src));
    if (!id) throw new Error(`No picture ${src} in the manifest.`);
    return id;
  };

  const entry = async (type: string, fields: Record<string, unknown>, published = true) => {
    const made = await call(`${env(space)}/entries`, {
      type,
      json: {
        fields: Object.fromEntries(
          Object.entries(fields)
            .filter(([, v]) => v !== undefined)
            .map(([k, v]) => [k, f(v)])
        )
      }
    });
    if (published) await publish(space, 'entries', made.sys.id, made.sys.version);
    return made.sys.id as string;
  };
  const authors = new Map<string, string>();
  for (const name of manifest.authors) authors.set(name, await entry('author', { name, slug: slugify(name) }));
  const categories = new Map<string, string>();
  for (const c of manifest.categories)
    categories.set(
      c.name,
      await entry('category', {
        name: c.name,
        slug: slugify(c.name),
        parent: c.parent ? link('Entry', categories.get(c.parent)!) : undefined
      })
    );

  for (const p of manifest.posts) {
    const { front, body } = read(p.file);
    const doc = toRichText(body, assetOf);
    // Contentful has no private or scheduled entry on its free plan: each is a draft, which the Delivery API leaves out.
    await entry(
      'post',
      {
        title: p.title,
        slug: p.slug,
        publishedDate: p.date,
        excerpt: front.description,
        featuredImage: front.image ? link('Asset', assetOf(front.image)) : undefined,
        body: doc.content!.length ? doc : undefined,
        authors: p.authors.map((a) => link('Entry', authors.get(a)!)),
        categories: p.categories.map((c) => link('Entry', categories.get(c)!)),
        tags: p.tags.length ? p.tags : undefined
      },
      p.status === 'published'
    );
    console.log(`Made ${p.slug}${p.status === 'published' ? '' : ' as a draft'}.`);
  }
}

async function postBySlug(slug: string): Promise<Entity> {
  const { space } = keys();
  const found = await call<Collection<Entity>>(`${env(space)}/entries?content_type=post&fields.slug=${encodeURIComponent(slug)}`);
  if (found.items.length !== 1) throw new Error(`Found ${found.items.length} posts at ${slug}.`);
  return found.items[0]!;
}

async function retitle(updated: boolean): Promise<void> {
  const k = keys();
  const { space, locale } = k;
  const titleOf = (post: Entity) => {
    const title = post.fields.title?.[locale];
    if (typeof title !== 'string') throw new Error(`${CHANGED} has no title in ${locale}.`);
    return title;
  };
  let post = await postBySlug(CHANGED);
  if (post.sys.publishedVersion === undefined) throw new Error(`${CHANGED} isn't published.`);
  // Publishing the retitle publishes the whole entry, so edits waiting on it are left for a person, unless they are
  // this script's own retitle, saved by a run whose publish failed: that is published to finish it.
  if (post.sys.version !== post.sys.publishedVersion + 1) {
    if (!k.retitling || titleOf(post) !== k.retitling)
      throw new Error(`${CHANGED} has changes that aren't published: publish or discard them first.`);
    await publish(space, 'entries', post.sys.id, post.sys.version);
    post = await postBySlug(CHANGED);
  }
  const current = titleOf(post);
  const title = current.replace(/ \(updated\)$/, '');
  const wanted = updated ? `${title} (updated)` : title;
  if (current !== wanted) {
    post.fields.title![locale] = wanted;
    saveKeys({ ...k, retitling: wanted });
    // The entry is replaced whole, so its metadata (tags) goes back with its fields.
    const saved = await call(`${env(space)}/entries/${post.sys.id}`, {
      method: 'PUT',
      version: post.sys.version,
      json: { fields: post.fields, ...(post.metadata ? { metadata: post.metadata } : {}) }
    });
    await publish(space, 'entries', post.sys.id, saved.sys.version);
  }
  saveKeys({ ...k, retitling: undefined });
}

const run: Record<string, () => Promise<void>> = {
  fill,
  async key() {
    const k = keys();
    if (k.apiKeyId) throw new Error('There is a Delivery API key already.');
    const made = await call<Entity & { accessToken: string }>(`/spaces/${k.space}/api_keys`, {
      json: { name: 'Import corpus recorder', description: 'The import corpus (#5597)', environments: [link('Environment', 'master')] }
    });
    saveKeys({ ...k, apiKeyId: made.sys.id, delivery: made.accessToken });
    console.log('Made a Delivery API key.');
  },
  async unkey() {
    const k = keys();
    if (!k.apiKeyId) throw new Error('There is no Delivery API key.');
    await call(`/spaces/${k.space}/api_keys/${k.apiKeyId}`, { method: 'DELETE' });
    saveKeys({ ...k, apiKeyId: undefined, delivery: undefined });
    console.log('Deleted the Delivery API key.');
  },
  async change() {
    await retitle(true);
    console.log(`Changed ${CHANGED}'s title.`);
  },
  async delete() {
    const { space } = keys();
    const post = await postBySlug(DELETED);
    await call(`${env(space)}/entries/${post.sys.id}/published`, { method: 'DELETE', version: post.sys.version });
    console.log(`Unpublished ${DELETED}.`);
  },
  async restore() {
    const { space } = keys();
    const post = await postBySlug(DELETED);
    // Only an unpublished post is published again: one still published is left as it is, any draft edits with it.
    if (!post.sys.publishedVersion) await publish(space, 'entries', post.sys.id, post.sys.version);
    await retitle(false);
    console.log('Restored both.');
  }
};

const command = Object.hasOwn(run, args[0] ?? '') ? run[args[0]!] : undefined;
if (!command) {
  console.error(USAGE);
  process.exit(2);
}
command().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
